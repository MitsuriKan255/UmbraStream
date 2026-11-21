import { createReadStream } from 'node:fs';
import { constants } from 'node:fs';
import { access, copyFile, mkdir, mkdtemp, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { admin, audit, HttpError, type Context } from '../../context.js';
import { savedArtworkPath } from '../metadata/artwork.js';
import { execute } from '../scanning/probe.js';

import { backupName, cancelRestore, previewRestore, queueRestore, restoreSchema, restoreStatus } from './restore.js';
const customImageName = /^[a-f0-9-]{36}\.webp$/;

export function backupRoutes(app: FastifyInstance, ctx: Context, backups: BackupService) {
  const directory = backups.directory;

  const info = async (name: string) => {
    const file = await stat(join(directory, name)).catch(() => null);
    return file?.isFile() ? { name, bytes: file.size, createdAt: file.mtime.toISOString() } : null;
  };

  app.get('/api/admin/backups', async request => {
    admin(request);
    const names = await readdir(directory, { withFileTypes: true }).catch(() => []);
    const entries = names.filter(entry => entry.isFile() && backupName.test(entry.name)).map(entry => entry.name).sort().reverse();
    return (await Promise.all(entries.map(info))).filter(entry => entry !== null);
  });

  app.get('/api/admin/backups/:file', async (request, reply) => {
    admin(request);
    const { file } = z.object({ file: z.string().regex(backupName) }).parse(request.params);
    const entry = await info(file);
    if (!entry) throw new HttpError(404, 'Copia no disponible.');
    return reply.type('application/gzip').header('Content-Disposition', 'attachment; filename="' + file + '"')
      .header('Content-Length', entry.bytes).send(createReadStream(join(directory, file)));
  });

  app.get('/api/admin/backups/settings', async request => { admin(request); return backups.view(); });
  app.patch('/api/admin/backups/settings', async request => {
    const account = admin(request);
    const changes = z.object({ auto: z.boolean().optional(), keep: z.number().int().min(1).max(60).optional(),
      folder: z.string().trim().max(1024).optional() }).strict().parse(request.body);
    if (changes.folder) await checkFolder(changes.folder);
    await ctx.db.$transaction(Object.entries(changes).map(([key, value]) => ctx.db.setting.upsert({
      where: { key: settingKeys[key as keyof typeof settingKeys] }, update: { value: String(value) },
      create: { key: settingKeys[key as keyof typeof settingKeys], value: String(value) } })));
    await audit(ctx, account.username, 'backup.settings', 'Se actualizaron las copias automáticas.');
    return backups.view();
  });
  app.get('/api/admin/backups/restore/status', async request => { admin(request); return restoreStatus(ctx.config); });
  app.delete('/api/admin/backups/restore/status', async (request, reply) => {
    admin(request); await cancelRestore(ctx.config); return reply.code(204).send();
  });
  app.get('/api/admin/backups/:file/preview', { config: { rateLimit: { max: 6, timeWindow: '1 minute' } } }, async request => {
    admin(request);
    return previewRestore(ctx.config, z.object({ file: z.string().regex(backupName) }).parse(request.params).file, await restoreSchema(ctx.db));
  });
  app.post('/api/admin/backups/:file/restore', { config: { rateLimit: { max: 3, timeWindow: '1 minute' } } }, async (request, reply) => {
    const account = admin(request);
    const { file } = z.object({ file: z.string().regex(backupName) }).parse(request.params);
    z.object({ confirmed: z.literal(true) }).strict().parse(request.body);
    await queueRestore(ctx.config, file, await restoreSchema(ctx.db));
    await audit(ctx, account.username, 'backup.restore.queued', 'Se preparó la restauración de ' + file);
    return reply.code(202).send({ file });
  });

  app.post('/api/admin/backups', { config: { rateLimit: { max: 4, timeWindow: '1 minute' } } }, async (request, reply) => {
    const account = admin(request);
    const created = await backups.create(account.username);
    return reply.code(201).send(await info(created));
  });
}

const settingKeys = { auto: 'backupAuto', keep: 'backupKeep', folder: 'backupFolder' } as const;
const day = 24 * 60 * 60 * 1000;

async function checkFolder(folder: string) {
  if (!isAbsolute(folder)) throw new HttpError(400, 'Indica una ruta absoluta para la carpeta de copias.');
  const entry = await stat(folder).catch(() => null);
  if (!entry?.isDirectory()) throw new HttpError(400, 'La carpeta de copias no existe o no está disponible.');
  await access(folder, constants.W_OK).catch(() => { throw new HttpError(400, 'UmbraStream no puede escribir en esa carpeta.'); });
}

async function newestFirst(folder: string) {
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
  return entries.filter(entry => entry.isFile() && backupName.test(entry.name)).map(entry => entry.name).sort().reverse();
}

async function prune(folder: string, keep: number) {
  for (const name of (await newestFirst(folder)).slice(keep)) await rm(join(folder, name), { force: true });
}

// Copias diarias automáticas: se conservan las más recientes y, si se indica, se replican en otra carpeta.
export class BackupService {
  readonly directory: string;
  private active = false;
  private timer?: NodeJS.Timeout;
  private lastError: string | null = null;

  constructor(private readonly ctx: Context) {
    this.directory = join(ctx.config.DATA_DIR, 'backups');
  }

  async options() {
    const rows = await this.ctx.db.setting.findMany({ where: { key: { in: Object.values(settingKeys) } } });
    const value = new Map(rows.map(row => [row.key, row.value]));
    const keep = Number(value.get(settingKeys.keep) ?? 7);
    return { auto: value.get(settingKeys.auto) !== 'false', keep: Number.isInteger(keep) && keep >= 1 ? keep : 7, folder: value.get(settingKeys.folder) ?? '' };
  }

  async view() {
    const [options, names] = await Promise.all([this.options(), newestFirst(this.directory)]);
    const latest = names[0] ? await stat(join(this.directory, names[0])).then(file => file.mtime.toISOString(), () => null) : null;
    return { ...options, latest, lastError: this.lastError };
  }

  start(delay = 120_000) {
    const check = () => void this.runIfDue().catch(() => undefined);
    this.timer = setTimeout(() => {
      check();
      this.timer = setInterval(check, 60 * 60 * 1000);
      this.timer.unref();
    }, delay);
    this.timer.unref();
  }

  close() { clearTimeout(this.timer); clearInterval(this.timer); }

  async runIfDue(now = Date.now()) {
    const options = await this.options();
    if (!options.auto || this.active) return null;
    // Hasta que se crea el administrador no hay nada que guardar.
    if (!await this.ctx.db.installation.findUnique({ where: { id: 1 } })) return null;
    const newest = (await newestFirst(this.directory))[0];
    const age = newest ? now - (await stat(join(this.directory, newest))).mtimeMs : Infinity;
    if (age < day) return null;
    try {
      const name = await this.create(null);
      this.lastError = null;
      return name;
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : 'No se pudo crear la copia automática.';
      await audit(this.ctx, null, 'backup.error', 'La copia automática falló: ' + this.lastError).catch(() => undefined);
      return null;
    }
  }

  private async afterCreate(name: string) {
    const options = await this.options();
    await prune(this.directory, options.keep);
    if (!options.folder) return;
    try {
      await checkFolder(options.folder);
      await copyFile(join(this.directory, name), join(options.folder, name));
      await prune(options.folder, options.keep);
    } catch (error) {
      this.lastError = 'La copia se guardó, pero no se pudo copiar a ' + options.folder + ': ' + (error instanceof Error ? error.message : 'error desconocido');
    }
  }

  async create(actor: string | null) {
      if (this.active) throw new HttpError(409, 'Ya se está creando una copia.');
      this.active = true;
      const ctx = this.ctx;
      const directory = this.directory;
      let temporary: string | undefined;
      try {
        await mkdir(directory, { recursive: true, mode: 0o700 });
        temporary = await mkdtemp(join(directory, '.snapshot-'));
        const snapshot = join(temporary, 'novastream.db');
        const assets = join(temporary, 'custom-artwork');
        const createdAt = new Date().toISOString();
        const name = 'UmbraStream-' + createdAt.replace(/[:.]/g, '-') + '.tar.gz';
        await mkdir(assets, { mode: 0o700 });
        const capture = async () => {
          await ctx.db.$executeRaw`VACUUM INTO ${snapshot}`;
          const copy = new DatabaseSync(snapshot);
          let images: string[];
          try {
            copy.exec("PRAGMA journal_mode=DELETE; DELETE FROM Session; DELETE FROM Setting WHERE key LIKE 'work:%';");
            const rows = copy.prepare(`SELECT DISTINCT json_extract(p.value, '$.name') AS name
              FROM "Media" m, json_each(m.overrides, '$.imageSelections') p WHERE json_type(p.value, '$.name') = 'text'`).all();
            images = rows.map(row => String(row.name)).filter(file => customImageName.test(file));
          } finally { copy.close(); }
          for (const file of images) {
            try { await copyFile(savedArtworkPath(ctx.config.DATA_DIR, file), join(assets, file)); }
            catch (error) {
              if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new HttpError(409, 'Una imagen cambió durante la copia. Vuelve a intentarlo.');
              throw error;
            }
          }
          return images.length;
        };
        const images = await capture();
        await writeFile(join(temporary, 'manifest.json'), JSON.stringify({ format: 1, createdAt, images }, null, 2), { mode: 0o600 });
        await execute('tar', ['-czf', join(temporary, name), '-C', temporary, 'novastream.db', 'custom-artwork', 'manifest.json'],
          { timeout: 120_000, maxBuffer: 256 * 1024 });
        await rename(join(temporary, name), join(directory, name));
        await audit(ctx, actor, 'backup.create', 'Se guardó la copia ' + name).catch(() => undefined);
        await this.afterCreate(name);
        return name;
      } finally {
        if (temporary) await rm(temporary, { recursive: true, force: true }).catch(() => undefined);
        this.active = false;
      }

  }
}
