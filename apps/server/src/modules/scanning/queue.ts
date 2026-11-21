import { Prisma, type ScanJob } from '@prisma/client';
import { opendir, realpath, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { confirmScanAllowed } from '../libraries/relocation-pause.js';
import { checkedRoot } from '../libraries/files.js';
import { audit, HttpError, type Context } from '../../context.js';
import { CatalogScan } from './catalog.js';
import { organizeLibrary, upgradeCatalog } from './organize.js';
import { format, probeVersion } from './probe.js';
import { libraryOptions, libraryOptionKey, libraryOptionPrefix, readLibraryOptions } from '../libraries/options.js';
import { FolderWatches } from './watch.js';
import { settings } from '../settings/values.js';

export type ScanMode = 'incremental' | 'full' | 'organize';
export const protectedScanPrefix = 'Se conservó el catálogo.';
export const included = { library: { select: { name: true } } } as const;

export class ScanQueue {
  private controller = new AbortController();
  private running: Promise<void> | undefined;
  private wake = false;
  private current: { id: string; controller: AbortController } | undefined;
  private timer: NodeJS.Timeout | undefined;

  private watches: FolderWatches;

  constructor(private ctx: Context) {
    this.watches = new FolderWatches(ctx, id => this.enqueue(id, 'incremental'));
  }

  refreshWatches() { this.watches.refresh(); }

  async start() {
    await upgradeCatalog(this.ctx);
    await this.ctx.db.scanJob.updateMany({ where: { status: 'running', cancelRequested: true },
      data: { status: 'cancelled', activeKey: null, finishedAt: new Date() } });
    await this.ctx.db.scanJob.updateMany({ where: { status: 'running' }, data: { status: 'queued' } });
    const legacy = await this.ctx.db.$queryRaw<{ libraryId: string }[]>`
      SELECT DISTINCT root."libraryId" FROM "MediaFile" file INNER JOIN "LibraryRoot" root ON root.id = file."rootId"
      WHERE file.mime LIKE 'video/%' AND COALESCE(json_extract(file.technical, '$.version'), 0) < ${probeVersion}`;
    for (const { libraryId } of legacy) await this.enqueue(libraryId, 'incremental').catch(error => {
      if (!(error instanceof HttpError && error.statusCode === 409)) throw error;
    });
    this.refreshWatches();
    this.timer = setInterval(() => {
      this.refreshWatches();
      void this.schedule().catch(() => console.error('UmbraStream: no se pudo programar el escaneo incremental.'));
    }, 60000);
    this.timer.unref();
    this.kick();
  }

  async close() {
    clearInterval(this.timer);
    this.controller.abort();
    this.current?.controller.abort();
    await Promise.all([this.watches.close(), this.running]);
  }

  async enqueue(libraryId: string, mode: ScanMode) {
    if (!await this.ctx.db.library.findUnique({ where: { id: libraryId } })) throw new HttpError(404, 'Biblioteca no encontrada.');
    try {
      const job = await this.ctx.db.$transaction(async tx => {
        await confirmScanAllowed(tx, libraryId);
        return tx.scanJob.create({ data: { libraryId, activeKey: libraryId, mode }, include: included });
      });
      this.kick();
      return job;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const active = await this.ctx.db.scanJob.findUnique({ where: { activeKey: libraryId }, include: included });
        if (active) return active;
      }
      throw error;
    }
  }

  async cancel(id: string) {
    const queued = await this.ctx.db.scanJob.updateMany({ where: { id, status: 'queued' },
      data: { status: 'cancelled', cancelRequested: true, activeKey: null, finishedAt: new Date() } });
    if (!queued.count) {
      const running = await this.ctx.db.scanJob.updateMany({ where: { id, status: 'running' }, data: { cancelRequested: true } });
      if (!running.count) throw new HttpError(409, 'La tarea ya ha finalizado.');
      if (this.current?.id === id) this.current.controller.abort();
    }
    return this.ctx.db.scanJob.findUniqueOrThrow({ where: { id }, include: included });
  }

  private async schedule() {
    this.kick();
    const { scanIntervalMinutes } = await settings(this.ctx);
    if (this.controller.signal.aborted) return;
    const values = await this.ctx.db.setting.findMany({ where: { key: { startsWith: libraryOptionPrefix } } });
    const overrides = new Map(values.map(row => [row.key, libraryOptions(row.value).interval]));
    const now = Date.now();
    const libs = await this.ctx.db.library.findMany({ select: { id: true, jobs: {
      where: { mode: { not: 'organize' } }, take: 1, orderBy: { createdAt: 'desc' }, select: { createdAt: true, activeKey: true }
    } } });
    for (const lib of libs) {
      const interval = overrides.get(libraryOptionKey(lib.id)) ?? -1;
      const minutes = interval < 0 ? scanIntervalMinutes : interval;
      if (!minutes) continue;
      const threshold = now - minutes * 60000;
      const last = lib.jobs[0];
      if (!last || !last.activeKey && last.createdAt.getTime() < threshold) {
        await this.enqueue(lib.id, 'incremental').catch(error => {
          if (!(error instanceof HttpError && error.statusCode === 409)) throw error;
        });
      }
    }
  }

  kick() {
    if (this.controller.signal.aborted) return;
    if (this.running) { this.wake = true; return; }
    this.wake = false;
    this.running = this.loop().catch(() => console.error('UmbraStream: la cola de escaneo se ha interrumpido.'))
      .finally(() => {
        this.running = undefined;
        if (this.wake) this.kick();
      });
  }

  private async loop() {
    while (!this.controller.signal.aborted) {
      const job = await this.ctx.db.scanJob.findFirst({ where: { status: 'queued' }, orderBy: { createdAt: 'asc' } });
      if (!job) return;
      const claimed = await this.ctx.db.scanJob.updateMany({ where: { id: job.id, status: 'queued' },
        data: { status: 'running', attempt: { increment: 1 }, startedAt: new Date(), processed: 0, total: 0, errorCount: 0 } });
      if (!claimed.count) continue;
      const controller = new AbortController();
      this.current = { id: job.id, controller };
      if (this.controller.signal.aborted || (await this.ctx.db.scanJob.findUnique({ where: { id: job.id } }))?.cancelRequested) controller.abort();
      try { await this.run(job, controller.signal); }
      finally { this.current = undefined; }
    }
  }

  private async run(job: ScanJob, signal: AbortSignal) {
    const { db } = this.ctx;
    const key = { id: job.id };
    let errors = 0;
    const report = async (file: string, message: string) => {
      errors++;
      if (errors <= 300) await db.scanError.create({ data: { jobId: job.id, file, message } });
    };
    const update = async (data: Prisma.ScanJobUpdateInput) => db.scanJob.update({ where: key, data });
    try {
      signal.throwIfAborted();
      await db.scanError.deleteMany({ where: { jobId: job.id } });
      const lib = await db.library.findUniqueOrThrow({ where: { id: job.libraryId }, include: { roots: true } });
      if (job.mode === 'organize') {
        const merged = await organizeLibrary(this.ctx, lib.id, signal);
        await update({ status: 'completed', activeKey: null, finishedAt: new Date(), total: merged, processed: merged });
        await audit(this.ctx, null, 'catalog.organize', `${lib.name} · ${merged} fichas agrupadas`);
        return;
      }
      const [config, options] = await Promise.all([settings(this.ctx), readLibraryOptions(db, lib.id)]);
      const catalog = new CatalogScan(this.ctx, lib, config, options, signal, report);
      let total = 0;
      let processed = 0;
      let reachable = 0;
      for (const root of lib.roots) {
        signal.throwIfAborted();
        const rootName = 'Carpeta ' + (lib.roots.indexOf(root) + 1);
        const existing = await db.mediaFile.findMany({ where: { rootId: root.id } });
        const seen = new Map(existing.map(file => [file.relativePath, file]));
        const candidates: { path: string; size: number; modifiedMs: number }[] = [];
        let complete = true;
        const walk = async (folder: string) => {
          signal.throwIfAborted();
          let directory;
          try {
            const absolute = join(root.path, folder);
            if (await realpath(absolute) !== absolute) throw new Error();
            directory = await opendir(absolute);
          } catch {
            complete = false;
            await report(folder || rootName, protectedScanPrefix + ' No se pudo abrir la carpeta.');
            return;
          }
          if (!folder) reachable++;
          try {
            for await (const entry of directory) {
              signal.throwIfAborted();
              if (entry.name.startsWith('.')) continue;
              const part = join(folder, entry.name);
              if (entry.isDirectory()) await walk(part);
              if (!entry.isFile()) continue;
              const mime = format(part)?.[0];
              const prefix = lib.kind === 'photo' ? 'image/' : lib.kind === 'music' ? 'audio/' : 'video/';
              if (!mime?.startsWith(prefix)) continue;
              try {
                const info = await stat(join(root.path, part));
                candidates.push({ path: part, size: info.size, modifiedMs: Math.trunc(info.mtimeMs) });
              } catch {
                complete = false;
                await report(part, 'No se pudo leer el archivo.');
              }
            }
          } catch (error) {
            signal.throwIfAborted();
            if (!(error instanceof Error)) throw error;
            complete = false;
            await report(folder || rootName, protectedScanPrefix + ' No se pudo completar la lectura de la carpeta.');
          }
        };
        const canonical = await checkedRoot(this.ctx, root.path).catch(() => null);
        if (canonical !== root.path) {
          await report(root.path, protectedScanPrefix + ' La carpeta no está accesible.');
          continue;
        }
        const initial = await stat(root.path).catch(() => null);
        await walk('');
        total += candidates.length;
        await update({ total, errorCount: errors });
        for (const candidate of candidates) {
          signal.throwIfAborted();
          const old = seen.get(candidate.path);
          seen.delete(candidate.path);
          try { await catalog.index(root, candidate, old, job.mode === 'full'); }
          catch (error) {
            signal.throwIfAborted();
            const message = error instanceof Error && ['FFprobe no pudo leer una pista multimedia válida.', 'El formato de la imagen no coincide con un tipo permitido.'].includes(error.message)
              ? error.message : 'No se pudo indexar el archivo.';
            await report(candidate.path, message);
          }
          processed++;
          if (processed % 5 === 0) await update({ processed, errorCount: errors });
        }
        signal.throwIfAborted();
        if (complete && seen.size) {
          const latest = await stat(root.path).catch(() => null);
          if (!initial || !latest?.isDirectory() || latest.dev !== initial.dev || latest.ino !== initial.ino) {
            complete = false;
            await report(root.path, protectedScanPrefix + ' La carpeta cambió o se desconectó durante el escaneo.');
          } else if (!candidates.length) {
            complete = false;
            await report(root.path, protectedScanPrefix + ' La carpeta tenía archivos indexados y ahora aparece vacía.');
          }
        }
        if (complete) {
          const removed = [...seen.values()];
          for (let start = 0; start < removed.length; start += 200) {
            await db.mediaFile.deleteMany({ where: { id: { in: removed.slice(start, start + 200).map(file => file.id) } } });
          }
        }
        await update({ processed, errorCount: errors });
      }
      signal.throwIfAborted();
      if (!reachable) throw new Error('No se pudo acceder a ninguna raíz.');
      const merged = options.merge && ['show', 'movie'].includes(lib.kind) ? await organizeLibrary(this.ctx, lib.id, signal) : 0;
      await db.$transaction([
        db.media.deleteMany({ where: { libraryId: lib.id, kind: { in: ['movie', 'episode', 'track', 'photo', 'extra'] }, files: { none: {} } } }),
        db.media.deleteMany({ where: { libraryId: lib.id, kind: { in: ['show', 'album', 'gallery'] }, children: { none: {} } } })
      ]);
      await update({ status: errors ? 'completed_with_errors' : 'completed', activeKey: null, finishedAt: new Date(), processed, errorCount: errors });
      await audit(this.ctx, null, 'scan.complete', `${lib.name} · ${processed} archivos · ${errors} incidencias${merged ? ' · ' + merged + ' fichas agrupadas' : ''}`);
    } catch (error) {
      if (signal.aborted) {
        const closing = this.controller.signal.aborted;
        const cancelled = (await db.scanJob.findUnique({ where: key }))?.cancelRequested;
        await update(closing && !cancelled ? { status: 'queued' } : { status: 'cancelled', activeKey: null, finishedAt: new Date() });
        return;
      }
      const retry = job.attempt < 1;
      await report('Escaneo', error instanceof Error && error.message === 'No se pudo acceder a ninguna raíz.' ? error.message : 'El escaneo se interrumpió.');
      await update({ status: retry ? 'queued' : 'failed', errorCount: errors, ...(retry ? {} : { activeKey: null, finishedAt: new Date() }) });
    }
  }
}
