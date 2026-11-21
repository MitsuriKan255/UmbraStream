import { spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readdir, rm, stat } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { join } from 'node:path';
import { HttpError, type Context } from '../../context.js';
import { cacheFiles, emptyCache } from '../maintenance/cache-files.js';
import { settings } from '../settings/values.js';
import { allowsSoftware, hardwareEncoders, capabilities, codecs, hasOutput, videoFilters, videoWidth, type Codec, type Resolution } from './profiles.js';
import { compatibleAac, transcodeCommand, type Attempt, type TranscodeOptions, type VideoSource } from './command.js';

type HlsTask = {
  id: string; fileId: string; directory: string; state: 'starting' | 'running' | 'ready' | 'failed';
  touch: number; proc?: ChildProcess; done?: Promise<void>; codec: Codec | null;
  produced: number; consumed: number; ahead: number; throttled?: boolean; speed?: number;
  attempt?: Attempt; stopped?: boolean; maximum: Resolution; offset: number; consumer?: string;
};

type PlaybackOptions = TranscodeOptions & { maxBitrate?: number; sdr?: boolean; codec?: Codec | 'auto'; supported?: Codec[]; resolution?: Resolution; audio?: number; remux?: boolean; offset?: number; consumer?: string };
const hardwareDecoders = ['h264','hevc','av1','vp9','mpeg2video','prores'];

export class Transcodes {
  private root: string;
  private jobs = new Map<string, HlsTask>();
  private timer?: NodeJS.Timeout;
  private cleaning?: Promise<void>;
  private planning: Promise<unknown> = Promise.resolve();

  constructor(private ctx: Context) { this.root = join(ctx.config.DATA_DIR, 'hls'); }

  async start() {
    await mkdir(this.root, { recursive: true });
    for (const entry of await readdir(this.root, { withFileTypes: true })) {
      if (entry.isDirectory() && /^[a-f0-9]{40}$/.test(entry.name)) await rm(join(this.root, entry.name), { recursive: true, force: true });
    }
    this.timer = setInterval(() => {
      this.cleaning ??= this.clean().catch(() => console.error('UmbraStream: no se pudo limpiar la caché de vídeo.'))
        .finally(() => { this.cleaning = undefined; });
    }, 12000);
    this.timer.unref();
  }

  private stop(task: HlsTask) {
    task.stopped = true;
    task.proc?.kill('SIGKILL');
  }

  async close() {
    clearInterval(this.timer);
    const jobs = [...this.jobs.values()];
    for (const task of jobs) this.stop(task);
    await Promise.allSettled([...jobs.map(task => task.done), this.cleaning]);
  }

  private async remove(task: HlsTask) {
    this.stop(task);
    await task.done;
    await rm(task.directory, { recursive: true, force: true });
    if (this.jobs.get(task.id) === task) this.jobs.delete(task.id);
  }

  snapshot() {
    const active = [...this.jobs.values()].filter(task => !task.stopped && (task.state === 'starting' || task.state === 'running'));
    return {
      limit: this.ctx.config.TRANSCODE_CONCURRENCY,
      active: active.map(({ id, fileId, codec, maximum, attempt }) => ({
        id, fileId, codec, maximum, encoder: attempt?.encoder || null,
        hardware: Boolean(attempt?.hardware), hardwareDecode: Boolean(attempt?.decode), throttled: Boolean(this.jobs.get(id)?.throttled)
      }))
    };
  }

  inUse(fileId: string) {
    return [...this.jobs.values()].some(task => task.fileId === fileId && !task.stopped
      && (task.state === 'starting' || task.state === 'running' || task.state === 'ready' && Date.now() - task.touch < 30000));
  }

  private async diskUsage(directory: string) {
    const result = await cacheFiles(directory, /^master\.m3u8$/);
    const entries = await readdir(directory, { withFileTypes: true }).catch(error => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    for (const entry of entries) {
      if (!entry.isDirectory() || !/^v\d{1,2}$/.test(entry.name)) continue;
      const size = await cacheFiles(join(directory, entry.name), /^(?:index\.m3u8|init_\d+\.mp4|seg\d+\.m4s)(?:\.tmp)?$/);
      result.bytes += size.bytes;
      result.files += size.files;
    }
    return result;
  }

  async storageUsage() {
    const result = emptyCache();
    for (const task of this.jobs.values()) {
      const size = await this.diskUsage(task.directory);
      result.bytes += size.bytes;
      result.files += size.files;
    }
    return result;
  }

  clearIdle(consumerInUse: (consumer: string) => boolean) {
    const work = this.planning.then(async () => {
      const result = emptyCache();
      const idle = (task: HlsTask) => task.state === 'failed' || task.state === 'ready' &&
        Date.now() - task.touch >= 45000 && (!task.consumer || !consumerInUse(task.consumer));
      for (const task of this.jobs.values()) {
        if (!idle(task)) continue;
        const size = await this.diskUsage(task.directory);
        if (!idle(task)) continue;
        await this.remove(task);
        result.bytes += size.bytes;
        result.files += size.files;
      }
      return result;
    });
    this.planning = work.catch(() => undefined);
    return work;
  }

  private async clean() {
    const list = [...this.jobs.values()].sort((a, b) => a.touch - b.touch);
    const limit = this.ctx.config.TRANSCODE_CACHE_GB * 1024 ** 3;
    const sizes = await Promise.all(list.map(task => folderSize(task.directory)));
    let bytes = sizes.reduce((sum, size) => sum + size, 0);
    const evictable = (task: HlsTask) => {
      const idle = Date.now() - task.touch;
      const expired = task.state !== 'starting' && idle > (task.state === 'running' ? 150000 : 3600000);
      return !task.stopped && (expired || bytes > limit && (idle > 30000 || bytes > limit * 1.1));
    };
    for (const [index, task] of list.entries()) {
      if (!evictable(task)) continue;
      const cleanup = this.planning.then(async () => {
        if (this.jobs.get(task.id) !== task || !evictable(task)) return false;
        await this.remove(task);
        return true;
      });
      this.planning = cleanup.catch(() => undefined);
      if (await cleanup) bytes -= sizes[index];
    }
  }

  find(id: string, fileId?: string) {
    const task = this.jobs.get(id);
    if (!task || (fileId !== undefined && task.fileId !== fileId) || task.stopped) throw new HttpError(404, 'La sesión de transcodificación ha caducado.');
    if (task.state !== 'failed') task.touch = Date.now();
    return task;
  }

  consume(task: HlsTask, name: string) {
    const index = /\/seg(\d+)\.m4s$/.exec(name)?.[1];
    if (index !== undefined) task.consumed = Math.max(task.consumed, Number(index) * 4);
    if (task.throttled && task.produced - task.consumed < task.ahead - 20 && task.proc?.kill('SIGCONT')) task.throttled = false;
  }

  request(source: VideoSource, options: PlaybackOptions = {}) {
    const work = this.planning.then(() => this.prepare(source, options));
    this.planning = work.catch(() => undefined);
    return work;
  }

  private async prepare(source: VideoSource, options: PlaybackOptions) {
    const [{ video: configured }, supported] = await Promise.all([settings(this.ctx), capabilities(this.ctx)]);
    const policy = { ...configured, maxBitrate: Math.min(configured.maxBitrate, options.maxBitrate ?? 80) };
    const client = options.supported ?? ['h264'];
    const tech = source.technical;
    if (!tech.video && !tech.audioTracks.length) throw new HttpError(422, 'El archivo carece de pistas compatibles.');
    if (options.audio !== undefined && !tech.audioTracks.slice(0, 8).some(track => track.index === options.audio)) {
      throw new HttpError(400, 'La pista de audio elegida no está disponible para HLS.');
    }
    const hardware = policy.acceleration !== 'software';
    const available = (codec: Codec) => client.includes(codec) && hasOutput(codec, policy, supported);
    const preferHevc = (tech.height ?? 0) > 1440 && policy.maxResolution > 1440 && (options.resolution ?? 2160) > 1440 &&
      hardwareEncoders(supported.encoders.hevc, policy.acceleration).length > 0;
    const ordered: Codec[] = preferHevc ? ['hevc','h264','av1'] : ['h264','hevc','av1'];
    const maximum = Math.min(policy.maxResolution, options.resolution ?? policy.maxResolution) as Resolution;
    const original = codecs.safeParse(tech.video).data;
    const offset = options.offset ?? 0;
    const hdr = ['HDR10', 'HDR10+', 'HLG'].includes(tech.range ?? '');
    const tone = hdr && Boolean(options.sdr || options.codec === 'h264');
    if (options.sdr && tech.range === 'Dolby Vision') throw new HttpError(422, 'El paso de Dolby Vision a SDR requiere una versión HDR10 compatible o una copia SDR.');
    if (options.subtitle !== undefined && !tech.subtitles.some(track => track.index === options.subtitle &&
      ['hdmv_pgs_subtitle', 'dvd_subtitle'].includes(track.codec_name ?? ''))) throw new HttpError(400, 'La pista de imagen elegida no existe.');
    const copy = Boolean(!offset && !tone && options.subtitle === undefined && options.remux && original && client.includes(original) && supported.ffmpeg &&
      (!options.codec || options.codec === 'auto' || original === options.codec) &&
      (original === 'h264' || (original === 'hevc' ? policy.allowHevc : policy.allowAv1)) &&
      tech.height && tech.height <= maximum && tech.width && tech.width <= videoWidth(maximum) && source.bitrate && source.bitrate <= policy.maxBitrate && tech.range !== 'Dolby Vision');
    const codec = tech.video ? (copy ? original : options.codec && options.codec !== 'auto' ? options.codec : ordered.find(available)) : 'h264';
    if (!codec || tech.video && !copy && !available(codec)) throw new HttpError(422, 'Ese códec no está disponible entre FFmpeg, la configuración y el navegador.');
    const convertHdr = tone || hdr && !copy && codec === 'h264';
    const filters = convertHdr ? await videoFilters(this.ctx) : null;
    const nativeTone = Boolean(filters?.has('scale_vt') && process.platform === 'darwin' && hardware && policy.hardwareDecode);
    const softwareTone = Boolean(filters?.has('zscale') && filters.has('tonemap'));
    if (convertHdr && !nativeTone && !softwareTone) throw new HttpError(422, 'Este FFmpeg no ofrece un filtro compatible para convertir HDR a SDR.');
    const id = createHash('sha256').update(JSON.stringify([source.id, source.modifiedMs, codec, maximum, policy, options, copy])).digest('hex').slice(0, 40);
    const current = this.jobs.get(id);
    if (current && current.state !== 'failed' && !current.stopped) return this.find(id, source.id);
    if (current && Date.now() - current.touch < 3000) throw new HttpError(503, 'FFmpeg no pudo preparar este archivo. Inténtalo de nuevo en unos segundos.');
    if (options.consumer) {
      const previous = [...this.jobs.values()].find(task => task.consumer === options.consumer && task.fileId === source.id &&
        !task.stopped && (task.state === 'starting' || task.state === 'running'));
      if (previous) await this.remove(previous);
    }
    const active = [...this.jobs.values()].filter(task => !task.stopped && (task.state === 'starting' || task.state === 'running'));
    if (active.length >= this.ctx.config.TRANSCODE_CONCURRENCY) {
      const idle = active.sort((a,b) => a.touch - b.touch)[0];
      if (Date.now() - idle.touch < 10000) throw new HttpError(503, 'La transcodificación está ocupada. Inténtalo en unos segundos.');
      await this.remove(idle);
      if (this.jobs.get(id) !== current) return this.find(id, source.id);
    }

    const encoders = supported.encoders[codec];
    const attempts: Attempt[] = [];
    if (copy) {
      const remux = { encoder: 'copy', hardware: false, decode: false };
      if (!options.dialog && tech.audioTracks.slice(0, 8).some(track => compatibleAac(track, options.surround ? 8 : 2))) attempts.push({ ...remux, copyAudio: true });
      attempts.push(remux);
    }
    if (!copy && tech.video) for (const encoder of hardwareEncoders(encoders, policy.acceleration)) {
      if (nativeTone && encoder.endsWith('_videotoolbox')) attempts.push({ encoder, hardware: true, decode: true, toneMap: 'videotoolbox' });
      if (!convertHdr && policy.hardwareDecode && hardwareDecoders.includes(tech.video)) attempts.push({ encoder, hardware: true, decode: true });
      if (!convertHdr || softwareTone) attempts.push({ encoder, hardware: true, decode: false, toneMap: convertHdr ? 'software' : undefined });
    }
    if (!copy && (!tech.video || allowsSoftware(codec, policy) && encoders.software)) {
      if (!convertHdr || softwareTone) attempts.push({ encoder: encoders.software ?? '', hardware: false, decode: false, toneMap: convertHdr ? 'software' : undefined });
      else if (nativeTone && encoders.software) attempts.push({ encoder: encoders.software, hardware: false, decode: true, toneMap: 'videotoolbox' });
    }
    if (!attempts.length) throw new HttpError(422, 'El modo de conversión elegido no admite este formato de origen.');
    const task: HlsTask = { id, fileId: source.id, directory: join(this.root, id), state: 'starting',
      touch: Date.now(), codec: tech.video ? codec : null, maximum, offset, consumer: options.consumer,
      produced: 0, consumed: 0, ahead: process.platform !== 'win32' && !copy ? policy.throttleSeconds ?? 0 : 0 };
    this.jobs.set(id, task);
    task.done = (async () => {
      if (current) await current.done;
      for (const attempt of attempts) {
        if (task.stopped) return;
        await rm(task.directory, { recursive: true, force: true });
        await mkdir(task.directory, { recursive: true });
        if (task.stopped) return;
        task.attempt = attempt;
        task.state = 'running';
        task.produced = 0;
        task.throttled = false;
        const args = transcodeCommand(source, codec, attempt, policy, maximum, options.audio, offset, options);
        task.speed = undefined;
        const child = spawn(this.ctx.config.FFMPEG_PATH, ['-progress', 'pipe:1', '-stats_period', '0.5', ...args],
          { cwd: task.directory, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
        task.proc = child;
        if (child.stdout) createInterface({ input: child.stdout }).on('line', line => {
          if (line.startsWith('out_time_us=')) {
            const produced = Number(line.slice(12)) / 1_000_000;
            if (Number.isFinite(produced)) task.produced = produced;
          }
          if (line.startsWith('speed=')) {
            const speed = Number.parseFloat(line.slice(6));
            if (Number.isFinite(speed) && speed > 0) task.speed = speed;
          }
          if (task.ahead && line === 'progress=continue' && !task.stopped && !task.throttled &&
              task.produced - task.consumed > task.ahead && child.kill('SIGSTOP')) task.throttled = true;
        });
        const success = await new Promise<boolean>(resolve => {
          child.once('error', () => resolve(false));
          child.once('close', code => resolve(code === 0));
        });
        if (task.stopped) return;
        task.throttled = false;
        if (success) { task.state = 'ready'; return; }
        if (await stat(join(task.directory, 'master.m3u8')).then(() => true, () => false)) break;
        task.state = 'starting';
      }
      task.state = 'failed';
      task.touch = Date.now();
    })().catch(() => { task.state = 'failed'; task.touch = Date.now(); });
    return task;
  }

  async state(task: HlsTask) {
    const ready = task.state !== 'starting' && await stat(join(task.directory, 'master.m3u8')).then(() => true, () => false);
    return {
      state: task.state === 'failed' ? 'failed' : ready ? 'ready' : 'preparing',
      codec: task.codec,
      encoder: task.attempt?.encoder || null,
      hardware: Boolean(task.attempt?.hardware),
      hardwareDecode: Boolean(task.attempt?.decode),
      remux: task.attempt?.encoder === 'copy',
      audioCopied: Boolean(task.attempt?.copyAudio),
      speed: task.speed, throttled: Boolean(task.throttled), toneMapped: Boolean(task.attempt?.toneMap),
      maxResolution: task.maximum, offset: task.offset
    };
  }
}

async function folderSize(path: string): Promise<number> {
  const entries = await readdir(path, { withFileTypes: true }).catch(() => []);
  const sizes = await Promise.all(entries.map(entry => entry.isDirectory() ? folderSize(join(path, entry.name))
    : stat(join(path, entry.name)).then(info => info.size, () => 0)));
  return sizes.reduce((total, size) => total + size, 0);
}
