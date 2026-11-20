import { createHash, randomUUID } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path';
import { Prisma } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { admin, HttpError, paramsId, type Context } from '../../context.js';
import type { Metadata, LocalImage } from '../metadata/nfo.js';
import type { ScanQueue } from '../scanning/queue.js';
import { checkedRoot, contains, safePath } from './files.js';
import { relocationDeadline, relocationPauseKey } from './relocation-pause.js';

const inputs = { rootId: z.uuid(), folder: z.string().trim().max(4096).default(''), destination: z.string().trim().min(1).max(4096) };
const preview = z.object(inputs).strict();
const confirm = z.object({ ...inputs, revision: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
const imageFields = ['artFile', 'backdropFile', 'logoFile', 'thumbFile', 'bannerFile'] as const;
const partition = (folder: string, path: string) => !folder || path === folder || path.startsWith(folder + sep);
type CheckOverlap = (tx: Prisma.TransactionClient, kind: string, paths: string[], existing: string[], id: string) => Promise<void>;

async function filesAt(ctx: Context, rootId: string, folder: string, tx: Prisma.TransactionClient = ctx.db) {
  const rows = await tx.mediaFile.findMany({
    where: { rootId, ...(folder ? { relativePath: { startsWith: folder + sep } } : {}) },
    orderBy: { id: 'asc' }, select: { id: true, relativePath: true, size: true, mediaId: true, modifiedMs: true }
  });
  return rows.filter(file => partition(folder, file.relativePath));
}

function catalogStamp(files: Awaited<ReturnType<typeof filesAt>>) {
  const digest = createHash('sha256');
  for (const file of files) digest.update(JSON.stringify([file.id, file.relativePath, String(file.size), file.modifiedMs, file.mediaId]));
  return digest.digest('hex');
}

export function relocationRoutes(app: FastifyInstance, ctx: Context, queue: ScanQueue, checkOverlap: CheckOverlap) {
  const rate = { config: { rateLimit: { max: 12, timeWindow: '1 minute' } } };
  async function plan(id: string, input: z.infer<typeof preview>) {
    const library = await ctx.db.library.findUnique({ where: { id }, include: { roots: { orderBy: { id: 'asc' } } } });
    const root = library?.roots.find(row => row.id === input.rootId);
    if (!library || !root) throw new HttpError(404, 'La carpeta de origen ya no está registrada.');
    if (await ctx.db.scanJob.findUnique({ where: { activeKey: id } })) throw new HttpError(409, 'Espera a que termine el escaneo antes de reubicar.');
    const folder = input.folder ? normalize(input.folder).replace(new RegExp(sep === '\\' ? '\\\\+$' : '/+$'), '') : '';
    if (input.folder && (isAbsolute(input.folder) || input.folder.split(/[/\\]/).includes('..') ||
        folder === '.' || !contains(root.path, resolve(root.path, folder)))) {
      throw new HttpError(400, 'La subcarpeta debe ser relativa a la raíz registrada, por ejemplo Anime/Nombre de la serie.');
    }
    const origin = resolve(root.path, folder);
    const destination = await checkedRoot(ctx, input.destination);
    if (contains(origin, destination) || contains(destination, origin)) {
      throw new HttpError(409, 'El destino tiene que estar separado de la carpeta de origen.');
    }
    const paths = library.roots.map(row => row.path);
    const target = folder ? library.roots.find(row => contains(row.path, destination)) : undefined;
    if (target && target.path === destination) throw new HttpError(409, 'Elige una subcarpeta dentro de la raíz de destino.');
    const targetRoot = folder ? target?.path ?? await checkedRoot(ctx, dirname(destination)) : destination;
    const prefix = folder ? relative(targetRoot, destination) : '';
    const nextPaths = !folder ? paths.map(path => path === root.path ? destination : path) : target ? paths : [...paths, targetRoot];
    if (new Set(nextPaths).size !== nextPaths.length) throw new HttpError(409, 'El destino ya está registrado en esta biblioteca.');
    await checkOverlap(ctx.db, library.kind, nextPaths, paths, id);

    const files = await filesAt(ctx, root.id, folder);
    if (folder && !files.length) throw new HttpError(404, 'No hay archivos indexados en esa subcarpeta.');
    const catalog = catalogStamp(files);
    const signature = createHash('sha256').update(JSON.stringify([root.id, origin, destination, targetRoot, library.kind, library.roots, catalog]));
    const problems: { path: string; reason: string }[] = [];
    const moves: { id: string; path: string; mediaId: string }[] = [];
    let issues = 0;
    const indexedPaths = target ? new Set((await ctx.db.mediaFile.findMany({ where: { rootId: target.id },
      select: { relativePath: true } })).map(row => row.relativePath)) : new Set<string>();
    const issue = (path: string, reason: string) => {
      issues++;
      if (problems.length < 20) problems.push({ path, reason });
    };

    for (let index = 0; index < files.length; index += 20) {
      const checks = await Promise.all(files.slice(index, index + 20).map(async file => {
        const tail = folder ? relative(folder, file.relativePath) : file.relativePath;
        const path = join(prefix, tail);
        const actual = await safePath(targetRoot, path).then(entry => stat(entry)).catch(() => undefined);
        const atOrigin = folder && await safePath(root.path, file.relativePath).then(() => true, () => false);
        const reason = !actual ? 'No está en el destino' : BigInt(actual.size) !== file.size ? 'El tamaño ha cambiado'
          : atOrigin ? 'El archivo sigue en la subcarpeta original' : indexedPaths.has(path) ? 'Ya hay un archivo indexado en el destino' : '';
        return { path, file, actual, reason };
      }));
      for (const { file, actual, path, reason } of checks) {
        if (reason) issue(file.relativePath, reason);
        else {
          moves.push({ id: file.id, path, mediaId: file.mediaId });
          signature.update(JSON.stringify([path, actual?.mtimeMs, actual?.ino, actual?.dev]));
        }
      }
    }

    const touched = new Set(files.map(file => file.mediaId));
    const edits: { id: string; identity: string; details: Prisma.InputJsonObject }[] = [];
    const rows = folder && !issues ? await ctx.db.media.findMany({ where: { libraryId: id }, select: {
      id: true, identity: true, details: true, kind: true, parentId: true,
      files: { select: { id: true } }
    } }) : [];
    const byId = new Map(rows.map(row => [row.id, row]));
    const parents = new Set(rows.filter(row => touched.has(row.id) && row.parentId).map(row => row.parentId!));
    const movingFiles = new Set(files.map(row => row.id));

    if (folder && !issues) {
      const sourceIdentity = root.id + '/' + folder;
      for (const parent of parents) {
        const row = byId.get(parent)!;
        const identity = row.identity.slice(row.identity.indexOf(':') + 1);
        if (identity !== sourceIdentity && !identity.startsWith(sourceIdentity + sep)) {
          issue(folder, 'Selecciona la carpeta completa de la serie, álbum o galería.');
        }
      }
      for (const child of rows) {
        if (child.parentId && parents.has(child.parentId) && child.files.some(file => !movingFiles.has(file.id))) {
          issue(folder, 'Parte de esta serie, álbum o galería permanece en otra carpeta indexada.');
          break;
        }
      }
      const rootId = target?.id ?? randomUUID();
      const replace = (name: string) => join(prefix, relative(folder, name));
      const known = new Map(rows.map(row => [row.identity, row.id]));
      for (const row of rows) {
        let identity = row.identity;
        const kind = ['show', 'album', 'gallery'].includes(row.kind) ? row.kind + ':' : '';
        const address = row.identity.slice(kind.length);
        if ((touched.has(row.id) || parents.has(row.id)) && (address === sourceIdentity || address.startsWith(sourceIdentity + sep))) {
          const before = address.slice(root.id.length + 1);
          identity = kind + rootId + '/' + replace(before);
          if (known.has(identity) && known.get(identity) !== row.id) issue(before, 'Ya existe una ficha identificada en el destino.');
        }
        const details = { ...row.details as Metadata };
        const image = (asset: LocalImage) => asset.rootId === root.id && partition(folder, asset.path) ? { rootId, path: replace(asset.path) } : asset;
        for (const key of imageFields) if (details[key]) details[key] = image(details[key]);
        if (details.localImages) {
          details.localImages = Object.fromEntries(Object.entries(details.localImages).map(([key, images]) => [key, images.map(image)]));
        }
        if (identity !== row.identity || JSON.stringify(details) !== JSON.stringify(row.details)) {
          edits.push({ id: row.id, identity, details: details as Prisma.InputJsonObject });
        }
      }
      return { root, targetId: rootId, target, targetRoot, folder, origin, destination, library, nextPaths, moves, edits, catalog,
        files: files.length, titles: new Set([...touched, ...parents]).size, issues, problems, revision: signature.digest('hex') };
    }
    return { root, targetId: root.id, target, targetRoot, folder, origin, destination, library, nextPaths, moves, edits, catalog,
      files: files.length, titles: touched.size, issues, problems, revision: signature.digest('hex') };
  }

  app.get('/api/libraries/:id/relocation/pause', async request => {
    admin(request);
    return { until: await relocationDeadline(ctx.db, paramsId.parse(request.params).id) };
  });
  app.put('/api/libraries/:id/relocation/pause', rate, async request => {
    admin(request);
    const { id } = paramsId.parse(request.params);
    const { paused } = z.object({ paused: z.boolean() }).strict().parse(request.body);
    const key = relocationPauseKey(id);
    if (!paused) {
      await ctx.db.setting.deleteMany({ where: { key } });
      return { until: null };
    }
    const until = Date.now() + 12 * 3600000;
    const value = String(until);
    await ctx.db.$transaction(async tx => {
      await tx.setting.upsert({ where: { key }, create: { key, value }, update: { value } });
      if (!await tx.library.findUnique({ where: { id }, select: { id: true } })) throw new HttpError(404, 'Biblioteca no disponible.');
      if (await tx.scanJob.findUnique({ where: { activeKey: id } })) throw new HttpError(409, 'Espera a que termine el escaneo antes de pausar la biblioteca.');
    });
    return { until };
  });

  app.post('/api/libraries/:id/relocation/preview', rate, async request => {
    admin(request);
    const { id } = paramsId.parse(request.params);
    const { origin, destination, targetRoot, folder, target, files, titles, issues, problems, revision } = await plan(id, preview.parse(request.body));
    return { origin, destination, targetRoot, addRoot: Boolean(folder && !target), files, titles, issues, problems, revision };
  });
  app.post('/api/libraries/:id/relocation', rate, async (request, reply) => {
    const actor = admin(request);
    const { id } = paramsId.parse(request.params);
    const { revision, ...input } = confirm.parse(request.body);
    const fresh = await plan(id, input);
    if (fresh.issues || fresh.revision !== revision) throw new HttpError(409, 'El origen o el destino ha cambiado. Repite la comprobación.');
    const job = await ctx.db.$transaction(async tx => {
      const task = await tx.scanJob.create({ data: { libraryId: id, activeKey: id, mode: 'incremental' } });
      const previous = await tx.library.findUniqueOrThrow({ where: { id }, include: { roots: { orderBy: { id: 'asc' } } } });
      if (previous.kind !== fresh.library.kind || JSON.stringify(fresh.library.roots) !== JSON.stringify(previous.roots) ||
          fresh.catalog !== catalogStamp(await filesAt(ctx, fresh.root.id, fresh.folder, tx))) {
        throw new HttpError(409, 'El catálogo cambió durante la comprobación. Repite la vista previa.');
      }
      await checkOverlap(tx, previous.kind, fresh.nextPaths, previous.roots.map(root => root.path), id);
      if (fresh.folder) {
        if (!fresh.target) await tx.libraryRoot.create({ data: { id: fresh.targetId, libraryId: id, path: fresh.targetRoot } });
        for (const move of fresh.moves) await tx.mediaFile.update({ where: { id: move.id }, data: { rootId: fresh.targetId, relativePath: move.path } });
        for (const { id, identity, details } of fresh.edits) await tx.media.update({ where: { id }, data: { identity, details } });
      } else {
        await tx.libraryRoot.update({ where: { id: fresh.root.id }, data: { path: fresh.destination } });
      }
      await tx.setting.deleteMany({ where: { key: relocationPauseKey(id) } });
      await tx.auditLog.create({ data: { actor: actor.username, action: 'library.relocate',
        message: fresh.library.name + ' · ' + fresh.files + ' archivos vinculados' } });
      return task;
    }, { timeout: 60000 });
    queue.kick();
    return reply.code(202).send({ files: fresh.files, titles: fresh.titles, jobId: job.id });
  });
}
