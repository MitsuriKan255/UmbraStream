import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { admin, HttpError, user, type Context } from '../../context.js';
import { accessible } from '../media/catalog.js';
import { source } from '../streaming/source.js';
import { settings } from '../settings/values.js';
import { capabilities, hardwareEncoders, type VideoSettings, videoFilters } from '../transcode/profiles.js';
import { transcodeCommand, type Attempt } from '../transcode/command.js';
import { probe } from '../scanning/probe.js';
import type { Transcodes } from '../transcode/hls.js';
import type { PlaybackSessions } from '../playback-progress/sessions.js';
import { PreviewCache, previewStep } from './previews.js';
import { emptyCache } from './cache-files.js';
import { deleteWork, getWork, listWork, saveWork, workFile, type Work } from './records.js';

const audioIndex = z.number().int().min(0).max(10000);
const ask = z.object({ kind: z.enum(['preview','optimized','offline']), version: z.uuid().optional(), resolution: z.union([z.literal(720), z.literal(1080)]).default(1080),
  audio: audioIndex.optional(), subtitle: audioIndex.optional() }).strict();
const params = z.object({ id: z.uuid() });
const summary = ({ technical: _technical, ...task }: Work) => task;

export class MediaMaintenance {
  private timer?: NodeJS.Timeout;
  private abort?: AbortController;
  private operation?: Promise<void>;
  private admission: Promise<unknown> = Promise.resolve();
  private directory: string;
  private outcome?: { id: string; done: number; total: number };
  private autoAt = 0;
  constructor(private ctx: Context, private sessions: PlaybackSessions, private hls: Transcodes, private preview: PreviewCache) {
    this.directory = join(ctx.config.DATA_DIR, 'optimized');
  }
  private serial<T>(action: () => Promise<T>) {
    const work = this.admission.then(action);
    this.admission = work.catch(() => undefined);
    return work;
  }

  async storageUsage() {
    const ready = (await listWork(this.ctx)).filter(row => row.kind !== 'preview' && row.state === 'ready');
    const optimized = { ...emptyCache(), pinnedFiles: 0, pinnedBytes: 0 };
    const offline = emptyCache();
    for (const row of ready) {
      if (!params.safeParse({ id: row.id }).success) continue;
      const info = await stat(join(this.directory, workFile(row.id))).catch(() => undefined);
      if (!info?.isFile()) continue;
      const target = row.kind === 'optimized' ? optimized : offline;
      target.bytes += info.size;
      target.files++;
      if (row.kind === 'optimized' && row.pinned) {
        optimized.pinnedFiles++;
        optimized.pinnedBytes += info.size;
      }
    }
    return { optimized, offline };
  }

  clearOptimized() {
    return this.serial(async () => {
      const result = emptyCache();
      for (const row of await listWork(this.ctx)) {
        if (row.kind !== 'optimized' || row.state !== 'ready' || row.pinned || !params.safeParse({ id: row.id }).success) continue;
        if (this.sessions.list().some(session => session.mediaId === row.mediaId) || this.hls.inUse(row.id)) continue;
        const path = join(this.directory, workFile(row.id));
        const info = await stat(path).catch(() => undefined);
        if (this.sessions.list().some(session => session.mediaId === row.mediaId) || this.hls.inUse(row.id)) continue;
        await rm(path, { force: true });
        await deleteWork(this.ctx, row.id);
        if (info?.isFile()) { result.files++; result.bytes += info.size; }
      }
      return result;
    });
  }

  previewUsage() { return this.preview.usage(); }

  clearPreviews() {
    return this.serial(async () => {
      if (this.operation) throw new HttpError(409, 'Hay una tarea multimedia en curso. Inténtalo cuando termine.');
      const work = (async () => {
        const result = await this.preview.clear();
        for (const row of await listWork(this.ctx)) {
          if (row.kind !== 'preview') continue;
          if (row.state === 'ready') await deleteWork(this.ctx, row.id);
          else if (row.state === 'queued' && row.done) await saveWork(this.ctx, { ...row, done: 0 });
        }
        this.autoAt = Date.now() + 60000;
        return result;
      })();
      this.operation = work.then(() => undefined, () => undefined);
      try { return await work; } finally { this.operation = undefined; }
    });
  }

  private async budget() {
    const stored = await this.ctx.db.setting.findUnique({ where: { key: 'optimized-budget' } });
    return z.coerce.number().int().min(1).max(500).catch(30).parse(stored?.value);
  }
  private foreground() {
    return this.sessions.list().some(session => !session.paused) || this.hls.snapshot().active.some(task => !task.throttled);
  }
  async start() {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    for (const row of await listWork(this.ctx)) {
      if (row.state === 'running') await saveWork(this.ctx, { ...row, state: 'queued' });
    }
    this.timer = setInterval(() => this.tick(), 3000);
    this.timer.unref();
  }
  async close() {
    clearInterval(this.timer);
    this.abort?.abort();
    await this.operation;
  }
  private tick() {
    if (this.operation || this.foreground()) return;
    const controller = new AbortController();
    this.abort = controller;
    this.operation = this.run(controller.signal).catch(() => undefined).finally(() => { this.operation = undefined; this.abort = undefined; });
  }
  private async autoPreview(rows: Work[]) {
    if (this.autoAt > Date.now()) return;
    this.autoAt = Date.now() + 60000;
    if ((await this.ctx.db.setting.findUnique({ where: { key: 'auto-preview' } }))?.value !== 'true') return;
    const pending = new Set(rows.filter(row => row.kind === 'preview').map(row => row.sourceId));
    const files = await this.ctx.db.mediaFile.findMany({ where: { media: { kind: { in: ['movie','episode'] }, createdAt: { gte: new Date(Date.now() - 14 * 86400_000) } },
      id: { notIn: [...pending] } }, include: { media: { select: { title: true } } }, take: 1, orderBy: { media: { createdAt: 'desc' } } });
    const file = files[0];
    if (file && rows.length < 600) await saveWork(this.ctx, { id: randomUUID(), kind: 'preview', mediaId: file.mediaId, sourceId: file.id, modifiedMs: file.modifiedMs, resolution: 720,
      title: file.media.title, state: 'queued', done: 0, total: 0, createdAt: Date.now() });
  }
  private async run(signal: AbortSignal) {
    const tasks = await listWork(this.ctx);
    const task = tasks.find(item => item.state === 'queued');
    if (!task) { await this.autoPreview(tasks); return; }
    if (this.foreground() || signal.aborted) return;
    const output = join(this.directory, workFile(task.id));
    try {
      const src = await source(this.ctx, task.mediaId, task.sourceId);
      if (task.modifiedMs !== undefined && task.modifiedMs !== src.modifiedMs) throw new Error('El archivo original ha cambiado. Vuelve a solicitar esta tarea.');
      if (!src.technical.video || !src.duration) throw new Error('El archivo no tiene vídeo compatible.');
      task.state = 'running';
      task.total = task.kind === 'preview' ? Math.ceil(src.duration / previewStep(src.duration)) : Math.ceil(src.duration);
      await saveWork(this.ctx, task);
      if (task.kind === 'preview') {
        while (task.done < task.total && !this.foreground() && !signal.aborted) {
          const point = task.done * previewStep(src.duration);
          await this.preview.read(src, point, signal);
          task.done++;
          this.outcome = { id: task.id, done: task.done, total: task.total };
        }
        task.state = task.done >= task.total ? 'ready' : 'queued';
      } else {
        const budget = await this.budget();
        const capacity = budget * 1024 ** 3;
        const used = tasks.reduce((sum, row) => sum + (row.state === 'ready' ? row.size ?? 0 : 0), 0);
        if (capacity - used < 128 * 1024 ** 2) throw new Error('La carpeta de copias ha alcanzado su límite de ' + budget + ' GiB.');
        await this.convert(task, src, output, capacity - used, signal);
        const result = await probe(this.ctx, output, signal);
        if (!result.duration || result.duration < src.duration * .92) throw new Error('La copia se quedó incompleta.');
        task.size = (await stat(output)).size;
        task.duration = result.duration;
        task.technical = result.technical;
        task.done = task.total;
        task.state = 'ready';
      }
    } catch (error) {
      if (task.kind !== 'preview') await rm(output, { force: true });
      task.state = signal.aborted ? 'queued' : 'failed';
      if (!signal.aborted) task.error = error instanceof HttpError ? error.message
        : error instanceof Error && /^(?:El archivo|La copia|La carpeta|Este FFmpeg|Dolby Vision)/.test(error.message) ? error.message : 'No se pudo preparar el archivo. Comprueba el formato y el espacio disponible.';
    } finally {
      this.outcome = undefined;
      await saveWork(this.ctx, task);
    }
  }
  private async convert(task: Work, src: Awaited<ReturnType<typeof source>>, output: string, allowance: number, signal: AbortSignal) {
    const [support, { video }] = await Promise.all([capabilities(this.ctx), settings(this.ctx)]);
    const { h264 } = support.encoders;
    const hdr = src.technical.range && src.technical.range !== 'SDR';
    if (src.technical.range === 'Dolby Vision') throw new Error('Dolby Vision requiere una copia original compatible o una versión SDR archivada.');
    const filters = hdr ? await videoFilters(this.ctx) : null;
    const attempts: Attempt[] = [];
    for (const encoder of hardwareEncoders(h264, video.acceleration)) {
      const native = hdr && encoder.endsWith('_videotoolbox') && filters?.has('scale_vt');
      const tone = !hdr ? undefined : native ? 'videotoolbox' : filters?.has('zscale') && filters.has('tonemap') ? 'software' : undefined;
      if (!hdr || tone) attempts.push({ encoder, hardware: true, decode: Boolean(native), toneMap: tone });
    }
    if (h264.software && (!hdr || filters?.has('zscale') && filters.has('tonemap'))) {
      attempts.push({ encoder: h264.software, hardware: false, decode: false, toneMap: hdr ? 'software' : undefined });
    }
    if (!attempts.length) throw new Error('Este FFmpeg no permite preparar una copia SDR compatible.');
    const policy: VideoSettings = { acceleration: 'auto', hardwareDecode: true, maxResolution: task.resolution, maxBitrate: task.resolution === 720 ? 3 : 7,
      softwareThreads: 2, adaptive: false, allowHevc: false, allowAv1: false };
    const tracks = src.technical.audioTracks;
    const audio = tracks.find(track => track.index === task.audio) ?? tracks.find(track => track.disposition?.default) ?? tracks[0];
    const input = task.kind === 'offline' ? { ...src, technical: { ...src.technical, audioTracks: audio ? [audio] : [] } } : src;
    const part = output + '.partial';
    try {
      for (const attempt of attempts) {
        signal.throwIfAborted();
        while (this.foreground() && !signal.aborted) await new Promise(resolve => setTimeout(resolve, 1000));
        signal.throwIfAborted();
        const hls = transcodeCommand(input, 'h264', attempt, policy, task.resolution, audio?.index, 0, { subtitle: task.subtitle });
        const args = hls.slice(0, hls.indexOf('-max_muxing_queue_size'));
        const child = spawn(this.ctx.config.FFMPEG_PATH, ['-y', '-progress', 'pipe:1', ...args, '-fs', String(allowance),
          '-movflags', '+faststart', '-f', 'mp4', part], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
        const stop = () => child.kill('SIGKILL');
        let paused = false;
        if (signal.aborted) stop();
        signal.addEventListener('abort', stop, { once: true });
        const timer = setInterval(() => {
          const waiting = this.foreground();
          if (waiting !== paused && process.platform !== 'win32') {
            if (child.kill(waiting ? 'SIGSTOP' : 'SIGCONT')) paused = waiting;
          }
        }, 1800);
        if (child.stdout) createInterface({ input: child.stdout }).on('line', line => {
          if (!line.startsWith('out_time_us=')) return;
          this.outcome = { id: task.id, done: Math.min(task.total, Math.floor(Number(line.slice(12)) / 1_000_000)), total: task.total };
        });
        const success = await new Promise<boolean>(resolve => {
          child.once('exit', code => resolve(code === 0));
          child.once('error', () => resolve(false));
        });
        clearInterval(timer);
        signal.removeEventListener('abort', stop);
        if (success) { await rename(part, output); return; }
        await rm(part, { force: true });
      }
      throw new Error('Conversión fallida');
    } finally { await rm(part, { force: true }); }
  }
  register(app: FastifyInstance) {
    const ctx = this.ctx;
    app.get('/api/me/work', async request => {
      const account = user(request);
      const tasks = (await listWork(ctx)).filter(row => row.owner === account.id || account.role === 'admin' && !row.owner);
      const config = account.role === 'admin' ? await ctx.db.setting.findUnique({ where: { key: 'auto-preview' } }) : null;
      return { autoPreview: config?.value === 'true', spaceLimit: account.role === 'admin' ? await this.budget() : undefined, tasks: tasks.reverse().map(row => ({ ...summary(row), ...(this.outcome?.id === row.id ? this.outcome : {}) })) };
    });
    app.put('/api/admin/work/:id/pin', async request => {
      admin(request);
      const { id } = params.parse(request.params);
      const { pinned } = z.object({ pinned: z.boolean() }).strict().parse(request.body);
      return this.serial(async () => {
        const row = await getWork(ctx, id);
        if (!row || row.kind !== 'optimized' || row.state !== 'ready') throw new HttpError(404, 'Copia optimizada no disponible.');
        await saveWork(ctx, { ...row, pinned });
        return { pinned };
      });
    });
    app.put('/api/admin/work/previews', async request => {
      admin(request);
      const { enabled } = z.object({ enabled: z.boolean() }).strict().parse(request.body);
      const key = 'auto-preview';
      await ctx.db.setting.upsert({ where: { key }, create: { key, value: String(enabled) }, update: { value: String(enabled) } });
      this.autoAt = 0;
      return { enabled };
    });
    app.put('/api/admin/work/storage', async request => {
      admin(request);
      const { gigabytes } = z.object({ gigabytes: z.number().int().min(1).max(500) }).strict().parse(request.body);
      const key = 'optimized-budget';
      await ctx.db.setting.upsert({ where: { key }, create: { key, value: String(gigabytes) }, update: { value: String(gigabytes) } });
      return { gigabytes };
    });
    app.post('/api/media/:id/work', { config: { rateLimit: { max: 12, timeWindow: '1 minute' } } }, async (request, reply) => {
      const account = user(request);
      const { id } = params.parse(request.params);
      const input = ask.parse(request.body);
      if (input.kind !== 'offline') admin(request);
      const media = await accessible(ctx, account, id);
      const original = await source(ctx, id, input.version);
      if (!original.technical.video) throw new HttpError(400, 'Selecciona un vídeo de la biblioteca.');
      if (input.audio !== undefined && !original.technical.audioTracks.some(track => track.index === input.audio)) throw new HttpError(400, 'Pista de audio no disponible.');
      if (input.subtitle !== undefined && !original.technical.subtitles.some(track => track.index === input.subtitle &&
        ['dvd_subtitle','hdmv_pgs_subtitle'].includes(track.codec_name ?? ''))) throw new HttpError(400, 'Pista de imagen no disponible.');
      const owner = input.kind === 'offline' ? account.id : undefined;
      const admission = this.serial(async () => {
        const tasks = await listWork(ctx);
        const known = tasks.find(row => row.state !== 'failed' && row.kind === input.kind && row.sourceId === original.id && row.modifiedMs === original.modifiedMs && row.owner === owner &&
          row.resolution === input.resolution && row.audio === input.audio && row.subtitle === input.subtitle);
        if (known) return known;
        if (tasks.length >= 600 || tasks.filter(row => row.state === 'queued').length >= 120) throw new HttpError(409, 'La cola está llena. Elimina algún trabajo finalizado.');
        const task: Work = { id: randomUUID(), kind: input.kind, mediaId: id, sourceId: original.id, modifiedMs: original.modifiedMs, resolution: input.resolution,
          owner, audio: input.audio, subtitle: input.subtitle, title: media.title, createdAt: Date.now(), state: 'queued', done: 0, total: 0 };
        await saveWork(ctx, task);
        return task;
      });
      return reply.code(202).send(summary(await admission));
    });
    app.delete('/api/me/work/:id', async (request, reply) => {
      const account = user(request);
      const { id } = params.parse(request.params);
      await this.serial(async () => {
        const row = await getWork(ctx, id);
        if (!row || row.owner !== account.id && (row.owner || account.role !== 'admin')) throw new HttpError(404, 'Tarea no disponible.');
        if (row.state === 'running' || this.outcome?.id === id) throw new HttpError(409, 'La tarea está en curso.');
        if (row.pinned) throw new HttpError(409, 'Desmarca la copia conservada para quitarla.');
        if (row.kind !== 'preview') await rm(join(this.directory, workFile(id)), { force: true });
        await deleteWork(ctx, id);
      });
      return reply.code(204).send();
    });
  }
}
