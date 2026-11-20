import type { Context } from '../../context.js';
import type { Technical } from '../scanning/probe.js';

export type Work = {
  id: string; kind: 'preview' | 'optimized' | 'offline'; mediaId: string; sourceId: string;
  resolution: 720 | 1080; modifiedMs?: number; audio?: number; subtitle?: number; owner?: string; title: string;
  state: 'queued' | 'running' | 'ready' | 'failed'; done: number; total: number; createdAt: number;
  size?: number; pinned?: boolean; duration?: number | null; technical?: Technical; error?: string;
};
const key = (id: string) => 'work:' + id;
export const workFile = (id: string) => id + '.mp4';

export async function listWork(ctx: Context) {
  return (await ctx.db.setting.findMany({ where: { key: { startsWith: 'work:' } }, take: 650 }))
    .flatMap(row => { try { return [JSON.parse(row.value) as Work]; } catch { return []; } })
    .sort((a, b) => a.createdAt - b.createdAt);
}
export async function getWork(ctx: Context, id: string) {
  const row = await ctx.db.setting.findUnique({ where: { key: key(id) } });
  return row ? JSON.parse(row.value) as Work : null;
}
export async function saveWork(ctx: Context, task: Work) {
  const value = JSON.stringify(task);
  await ctx.db.setting.upsert({ where: { key: key(task.id) }, update: { value }, create: { key: key(task.id), value } });
}
export async function deleteWork(ctx: Context, id: string) { await ctx.db.setting.deleteMany({ where: { key: key(id) } }); }

export async function generatedVersions(ctx: Context, mediaId: string) {
  const entries = await ctx.db.$queryRaw<{ value: string }[]>`
    SELECT value FROM Setting WHERE key LIKE 'work:%' AND json_extract(value, '$.mediaId') = ${mediaId}
      AND json_extract(value, '$.kind') = 'optimized' AND json_extract(value, '$.state') = 'ready'
      AND EXISTS (SELECT 1 FROM MediaFile f WHERE f.id = json_extract(value, '$.sourceId')
        AND f.modifiedMs = json_extract(value, '$.modifiedMs')) LIMIT 16
  `;
  return entries.map(({ value }) => JSON.parse(value) as Work).map(row => ({
    id: row.id, name: row.resolution + 'p SDR · Optimizada', video: 'h264', height: row.technical?.height ?? row.resolution,
    range: 'SDR', size: row.size ?? 0, mime: 'video/mp4', codecs: ['h264', ...(row.technical?.audio ? [row.technical.audio] : [])],
    bitrate: row.duration && row.size ? row.size * 8 / row.duration / 1e6 : null
  }));
}
