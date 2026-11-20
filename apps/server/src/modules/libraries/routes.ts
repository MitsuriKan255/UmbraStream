import { Prisma } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { admin, audit, HttpError, libraryAccess, libraryKind, paramsId, user, type Context } from '../../context.js';
import { included, type ScanQueue } from '../scanning/queue.js';
import { checkedRoot, contains } from './files.js';
import { libraryCovers, libraryCoverRoutes } from './covers.js';
import { relocationRoutes } from './relocate.js';
import { confirmScanAllowed, relocationPauseKey } from './relocation-pause.js';
import { folderBrowseRoutes } from './browse.js';
import { libraryOptions, libraryOptionsSchema, libraryOptionPrefix, libraryOptionKey, readLibraryOptions } from './options.js';
import { artFields, libraryCover } from '../media/catalog.js';

const schema = z.object({
  name: z.string().trim().min(1).max(100), kind: libraryKind,
  roots: z.array(z.string().trim().min(1).max(4096)).min(1).max(50),
  language: z.string().regex(/^[a-z]{2}(-[A-Z]{2})?$/).optional(),
  externalMetadata: z.boolean().optional(), options: libraryOptionsSchema.optional()
}).strict();

const latestJob = { jobs: { take: 1, orderBy: { createdAt: 'desc' as const } } };
const overlaps = (one: string, two: string) => contains(one, two) || contains(two, one);

async function checkOverlap(tx: Prisma.TransactionClient, kind: string, paths: string[], existing: string[] = [], id?: string) {
  const changed = paths.filter(path => !existing.includes(path));
  if (changed.some(path => paths.some(other => path !== other && overlaps(path, other)))) {
    throw new HttpError(409, 'Una de las carpetas está incluida en otra de esta biblioteca. Registra solo la carpeta superior.');
  }
  if (!changed.length) return;
  const roots = await tx.libraryRoot.findMany({
    where: { library: { kind }, ...(id ? { libraryId: { not: id } } : {}) },
    select: { path: true, library: { select: { name: true } } }
  });
  const conflict = roots.find(root => changed.some(path => overlaps(path, root.path)));
  if (conflict) throw new HttpError(409, 'Esta carpeta ya se escanea en «' + conflict.library.name + '».');
}

export function libraryRoutes(app: FastifyInstance, ctx: Context, queue: ScanQueue) {
  libraryCoverRoutes(app, ctx);
  folderBrowseRoutes(app, ctx);
  relocationRoutes(app, ctx, queue, checkOverlap);
  app.get('/api/libraries', async request => {
    const account = user(request);
    const visibleKinds = { in: ['show', 'movie', 'album', 'gallery'] };
    const libs = await ctx.db.library.findMany({
      where: libraryAccess(account), orderBy: { name: 'asc' },
      include: { ...latestJob, roots: true, _count: { select: { items: { where: { kind: visibleKinds } } } },
        items: { where: { kind: visibleKinds }, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], take: 4, select: artFields } }
    });
    const [covers, values] = await Promise.all([libraryCovers(ctx, libs.map(library => library.id)),
      account.role === 'admin' ? ctx.db.setting.findMany({ where: { key: { startsWith: libraryOptionPrefix } } }) : []]);
    const options = new Map(values.map(value => [value.key, value.value]));
    return libs.map(({ roots, items, ...library }) => ({
      ...library, customCover: covers.has(library.id), cover: covers.get(library.id) ?? libraryCover(items), ...(account.role === 'admin' ? { roots, options: libraryOptions(options.get(libraryOptionKey(library.id))) } : {})
    }));
  });
  app.post('/api/libraries', async (request, reply) => {
    const account = admin(request);
    const { roots, options, ...body } = schema.parse(request.body);
    const paths = [...new Set(await Promise.all(roots.map(root => checkedRoot(ctx, root))))];
    const library = await ctx.db.$transaction(async tx => {
      await checkOverlap(tx, body.kind, paths);
      const result = await tx.library.create({ data: { ...body, roots: { create: paths.map(path => ({ path })) } }, include: { roots: true } });
      if (options) await tx.setting.create({ data: { key: libraryOptionKey(result.id), value: JSON.stringify(options) } });
      await tx.scanJob.create({ data: { libraryId: result.id, activeKey: result.id, mode: 'full' } });
      return result;
    });
    queue.kick();
    queue.refreshWatches();
    await audit(ctx, account.username, 'library.create', library.name);
    return reply.code(201).send({ ...library, options: libraryOptions(options && JSON.stringify(options)) });
  });
  app.patch('/api/libraries/:id', async request => {
    const account = admin(request);
    const { id } = paramsId.parse(request.params);
    const { roots, options, ...body } = schema.partial().parse(request.body);
    const paths = roots && [...new Set(await Promise.all(roots.map(root => checkedRoot(ctx, root))))];
    try {
      const library = await ctx.db.$transaction(async tx => {
        await tx.scanJob.create({ data: { libraryId: id, activeKey: id, mode: 'full' } });
        await confirmScanAllowed(tx, id);
        const existing = await tx.library.findUniqueOrThrow({ where: { id }, include: { roots: true } });
        const previousPaths = existing.roots.map(root => root.path);
        const kind = body.kind ?? existing.kind;
        await checkOverlap(tx, kind, paths ?? previousPaths, kind === existing.kind ? previousPaths : [], id);
        if (body.kind && body.kind !== existing.kind) await tx.media.deleteMany({ where: { libraryId: id } });
        if (paths) {
          await tx.libraryRoot.deleteMany({ where: { libraryId: id, path: { notIn: paths } } });
          for (const path of paths.filter(path => !existing.roots.some(root => root.path === path))) {
            await tx.libraryRoot.create({ data: { libraryId: id, path } });
          }
          await tx.media.deleteMany({ where: { libraryId: id, kind: { in: ['movie', 'episode', 'track', 'photo', 'extra'] }, files: { none: {} } } });
          await tx.media.deleteMany({ where: { libraryId: id, kind: { in: ['show', 'album', 'gallery'] }, children: { none: {} } } });
        }
        const configured = await readLibraryOptions(tx, id);
        if (options) {
          const key = libraryOptionKey(id);
          const value = JSON.stringify({ ...configured, ...options });
          await tx.setting.upsert({ where: { key }, create: { key, value }, update: { value } });
        }
        const result = await tx.library.update({ where: { id }, data: body, include: { roots: true } });
        return { ...result, options: { ...configured, ...options } };
      });
      queue.kick();
      queue.refreshWatches();
      await audit(ctx, account.username, 'library.update', library.name);
      return library;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new HttpError(409, 'Espera a que finalice el escaneo para editar esta biblioteca.');
      throw error;
    }
  });
  app.delete('/api/libraries/:id', async (request, reply) => {
    const account = admin(request);
    const { id } = paramsId.parse(request.params);
    await ctx.db.$transaction(async tx => {
      if (await tx.scanJob.findUnique({ where: { activeKey: id } })) throw new HttpError(409, 'Cancela el escaneo antes de eliminar esta biblioteca.');
      const deleted = await tx.library.delete({ where: { id } });
      await tx.setting.deleteMany({ where: { key: { in: [relocationPauseKey(id), libraryOptionKey(id)] } } });
      await tx.auditLog.create({ data: { actor: account.username, action: 'library.delete', message: deleted.name } });
    });
    queue.refreshWatches();
    return reply.code(204).send();
  });
  app.post('/api/libraries/:id/scan', async (request, reply) => {
    admin(request);
    const { id } = paramsId.parse(request.params);
    const { mode } = z.object({ mode: z.enum(['incremental', 'full', 'organize']).default('incremental') }).strict().parse(request.body ?? {});
    return reply.code(202).send(await queue.enqueue(id, mode));
  });
  app.post('/api/libraries/scan', async (request, reply) => {
    const actor = admin(request);
    const libraries = await ctx.db.library.findMany({ select: { id: true } });
    const jobs = [];
    for (const library of libraries) {
      try { jobs.push(await queue.enqueue(library.id, 'incremental')); }
      catch (error) { if (!(error instanceof HttpError && error.statusCode === 409)) throw error; }
    }
    await audit(ctx, actor.username, 'scan.all', 'Se solicitó escanear todas las bibliotecas.');
    return reply.code(202).send({ count: jobs.length });
  });
  app.get('/api/jobs', async request => {
    admin(request);
    return ctx.db.scanJob.findMany({ take: 80, orderBy: { createdAt: 'desc' }, include: included });
  });
  app.get('/api/jobs/:id', async request => {
    admin(request);
    const { id } = paramsId.parse(request.params);
    return ctx.db.scanJob.findUniqueOrThrow({ where: { id }, include: { ...included, errors: { take: 300, orderBy: { id: 'asc' } } } });
  });
  app.post('/api/jobs/:id/cancel', async request => {
    admin(request);
    return queue.cancel(paramsId.parse(request.params).id);
  });
  app.post('/api/jobs/:id/retry', async (request, reply) => {
    admin(request);
    const { id } = paramsId.parse(request.params);
    const old = await ctx.db.scanJob.findUniqueOrThrow({ where: { id } });
    if (!['failed', 'cancelled', 'completed_with_errors'].includes(old.status)) throw new HttpError(409, 'Esta tarea no se puede reintentar.');
    return reply.code(202).send(await queue.enqueue(old.libraryId, old.mode === 'full' || old.mode === 'organize' ? old.mode : 'incremental'));
  });
}
