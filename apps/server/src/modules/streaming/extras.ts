import type { Context } from '../../context.js';
import { execute, ffInput, type Technical } from '../scanning/probe.js';

import { parseExtras, type PlaybackExtras, type ProbeRecord } from '../scanning/chapters.js';

export class MediaExtras {
  private cache = new Map<string, Promise<PlaybackExtras>>();
  private pending = 0;
  constructor(private ctx: Context) {}

  read(file: { id: string; modifiedMs: number; absolute: string; technical: Technical }) {
    if (file.technical.extras?.forced) return Promise.resolve(file.technical.extras);
    const key = file.id + ':' + file.modifiedMs;
    const cached = this.cache.get(key);
    if (cached) return cached;
    const empty: PlaybackExtras = { chapters: [], fonts: [], styled: [], forced: [], ...file.technical.extras };
    if (!file.technical.video || this.pending >= 3) return Promise.resolve(empty);
    this.pending++;
    const task = execute(this.ctx.config.FFPROBE_PATH, ['-v', 'error', '-show_chapters', '-show_streams', '-of', 'json', ...ffInput(file.absolute)],
      { timeout: 6500, maxBuffer: 1024 * 1024 }).then(({ stdout }) => parseExtras(JSON.parse(stdout) as ProbeRecord))
      .catch(() => { this.cache.delete(key); return empty; }).finally(() => { this.pending--; });
    if (this.cache.size >= 128) this.cache.delete(this.cache.keys().next().value!);
    this.cache.set(key, task);
    return task;
  }
}
