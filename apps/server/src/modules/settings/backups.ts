import { createReadStream } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { admin, audit, HttpError, type Context } from '../../context.js';
import { savedArtworkPath } from '../metadata/artwork.js';
import { execute } from '../scanning/probe.js';

import { backupName, cancelRestore, previewRestore, queueRestore, restoreSchema, restoreStatus } from './restore.js';
const customImageName = /^[a-f0-9-]{36}\.webp$/;

export function backupRoutes(app: FastifyInstance, ctx: Context) {
  const directory = join(ctx.config.DATA_DIR, 'backups');
  let active = false;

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
    if (active) throw new HttpError(409, 'Ya se está creando una copia.');
    active = true;
    let temporary: string | undefined;
    try {
      await mkdir(directory, { recursive: true, mode: 0o700 });
      temporary = await mkdtemp(join(directory, '.snapshot-'));
      const snapshot = join(temporary, 'novastream.db');
      const assets = join(temporary, 'custom-artwork');
      const createdAt = new Date().toISOString();
      const name = 'NovaStream-' + createdAt.replace(/[:.]/g, '-') + '.tar.gz';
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
      await audit(ctx, account.username, 'backup.create', 'Se guardó la copia ' + name).catch(() => undefined);
      return reply.code(201).send(await info(name));
    } finally {
      if (temporary) await rm(temporary, { recursive: true, force: true }).catch(() => undefined);
      active = false;
    }
  });
}
