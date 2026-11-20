import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { HttpError, type Context } from '../../context.js';
import { getWork, workFile, type Work } from '../maintenance/records.js';
import { checkedRoot, safePath } from '../libraries/files.js';
import type { Technical } from '../scanning/probe.js';

type MediaSource = { id: string; absolute: string; technical: Technical; bitrate?: number; generated?: Work; mime: string;
  relativePath: string; root: { path: string }; duration: number | null; size: bigint; modifiedMs: number };

export async function source(ctx: Context, mediaId: string, version?: string, accountId?: string): Promise<MediaSource> {
  if (version && accountId) {
    const job = await getWork(ctx, version);
    const original = job && await ctx.db.mediaFile.findFirst({ where: { id: job.sourceId, mediaId, modifiedMs: job.modifiedMs }, select: { id: true } });
    if (original && job?.mediaId === mediaId && job.kind !== 'preview' && job.state === 'ready' && (!job.owner || job.owner === accountId) && job.technical) {
      const path = join(ctx.config.DATA_DIR, 'optimized');
      const relativePath = workFile(job.id);
      const absolute = await safePath(path, relativePath).catch(() => null);
      const file = absolute ? await stat(absolute).catch(() => null) : null;
      if (absolute && file?.isFile() && file.size === job.size) return {
        id: job.id, root: { path }, relativePath, absolute, mime: 'video/mp4', duration: job.duration ?? null, generated: job,
        technical: job.technical, size: BigInt(file.size), modifiedMs: Math.trunc(file.mtimeMs),
        bitrate: job.duration ? file.size * 8 / job.duration / 1e6 : undefined
      };
    }
  }
  const files = await ctx.db.mediaFile.findMany({ where: { mediaId, id: version }, orderBy: { id: 'asc' }, include: { root: true } });
  let changed = false;
  const roots = new Map<string, string | null>();
  for (const file of files) {
    const { path } = file.root;
    if (!roots.has(path)) roots.set(path, await checkedRoot(ctx, path).catch(() => null));
    if (roots.get(path) !== path) continue;
    const absolute = await safePath(path, file.relativePath).catch(() => null);
    if (!absolute) continue;
    const current = await stat(absolute).catch(() => null);
    if (!current) continue;
    if (Math.trunc(current.mtimeMs) !== file.modifiedMs || BigInt(current.size) !== file.size) {
      changed = true;
      continue;
    }
    return { ...file, absolute, technical: file.technical as unknown as Technical, bitrate: file.duration ? Number(file.size) * 8 / file.duration / 1e6 : undefined };
  }
  if (changed) throw new HttpError(409, 'El archivo ha cambiado. Vuelve a escanear la biblioteca.');
  throw new HttpError(404, 'Archivo no disponible.');
}
