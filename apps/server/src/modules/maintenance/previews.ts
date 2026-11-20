import { cacheFiles } from './cache-files.js';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { HttpError, type Context } from '../../context.js';
import { execute, ffInput } from '../scanning/probe.js';
import type { source } from '../streaming/source.js';

export function previewStep(duration: number) { return Math.max(15, Math.ceil(duration / 72)); }

export class PreviewCache {
  private pending = new Map<string, Promise<void>>();
  private directory: string;
  private cleaning?: ReturnType<typeof cacheFiles>;
  constructor(private ctx: Context) { this.directory = join(ctx.config.DATA_DIR, 'art', 'previews'); }

  usage() { return cacheFiles(this.directory, /^[a-f0-9]{64}\.jpg$/); }

  clear() {
    if (this.pending.size || this.cleaning) throw new HttpError(409, 'Hay una previsualización en preparación. Inténtalo en unos segundos.');
    this.cleaning = cacheFiles(this.directory, /^[a-f0-9]{64}\.jpg$/, true).finally(() => { this.cleaning = undefined; });
    return this.cleaning;
  }

  async read(src: Awaited<ReturnType<typeof source>>, second: number, signal?: AbortSignal) {
    if (!src.duration || !src.technical.video) throw new HttpError(404, 'Vista previa no disponible.');
    const step = previewStep(src.duration);
    const time = Math.floor(Math.min(second, Math.max(0, src.duration - .4)) / step) * step;
    const key = createHash('sha256').update(JSON.stringify([src.id, src.modifiedMs, time, 'seek-preview'])).digest('hex');
    await this.cleaning;
    const directory = this.directory;
    const path = join(directory, key + '.jpg');
    if (await stat(path).then(info => info.isFile(), () => false)) return path;
    let pending = this.pending.get(key);
    if (!pending) {
      if (this.pending.size >= 3) throw new HttpError(503, 'Generando vistas previas.');
      pending = (async () => {
        await mkdir(directory, { recursive: true });
        const legacy = join(this.ctx.config.DATA_DIR, 'art', key + '.jpg');
        if (await rename(legacy, path).then(() => true, () => false)) return;
        const { stdout } = await execute(this.ctx.config.FFMPEG_PATH, ['-nostdin', '-v', 'error', '-threads', '2', '-ss', String(time),
          ...ffInput(src.absolute), '-map', '0:V:0', '-vf', 'scale=256:-2', '-frames:v', '1', '-threads:v', '1', '-c:v', 'mjpeg', '-f', 'image2pipe', 'pipe:1'],
          { encoding: 'buffer', maxBuffer: 1024 * 1024, timeout: 8500, signal });
        if (!stdout.length) throw new Error('Imagen vacía');
        const temporary = path + '.' + randomUUID();
        try { await writeFile(temporary, stdout); await rename(temporary, path); }
        finally { await rm(temporary, { force: true }); }
      })().finally(() => this.pending.delete(key));
      this.pending.set(key, pending);
    }
    try { await pending; } catch { throw new HttpError(404, 'Vista previa no disponible.'); }
    return path;
  }
}
