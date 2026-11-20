import { basename } from 'node:path';
import type { Prisma } from '@prisma/client';
import type { Technical } from '../scanning/probe.js';

export const versionFields = { id: true, rootId: true, relativePath: true, size: true, technical: true, mime: true, duration: true } satisfies Prisma.MediaFileSelect;

export function mediaVersion(file: Prisma.MediaFileGetPayload<{ select: typeof versionFields }>, admin = false) {
  const tech = file.technical as unknown as Technical;
  return { id: file.id, name: basename(file.relativePath), video: tech.video ?? null, height: tech.height ?? null,
    range: tech.range ?? null, size: Number(file.size), mime: file.mime, codecs: [tech.video, tech.audio].filter(Boolean),
    bitrate: file.duration ? Number(file.size) * 8 / file.duration / 1e6 : null, ...(admin ? { path: file.relativePath } : {}) };
}
