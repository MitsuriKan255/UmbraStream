import type { FastifyReply, FastifyRequest } from 'fastify';
import type { FileHandle } from 'node:fs/promises';

export function parseRange(range: string, size: number) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(range);
  if (!match || !size || !match[1] && !match[2]) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start > end || start >= size) return null;
  return { start, end };
}

export async function sendFile(request: FastifyRequest, reply: FastifyReply, file: FileHandle, size: number, mime: string) {
  const range = request.headers.range;
  const part = range ? parseRange(range, size) : null;
  reply.type(mime).header('Accept-Ranges', 'bytes');
  if (range && !part) {
    await file.close();
    return reply.code(416).header('Content-Range', 'bytes */' + size).send();
  }
  if (part) reply.code(206).header('Content-Range', `bytes ${part.start}-${part.end}/${size}`);
  reply.header('Content-Length', part ? part.end - part.start + 1 : size);
  if (request.method === 'HEAD') {
    await file.close();
    return reply.send();
  }
  return reply.send(file.createReadStream(part ?? undefined));
}
