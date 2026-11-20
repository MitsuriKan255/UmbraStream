import { randomBytes } from 'node:crypto';
import { Prisma } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import sharp from 'sharp';
import { z } from 'zod';
import { admin, HttpError, libraryAccess, paramsId, user, type Context } from '../../context.js';

const coverKey = (id: string) => 'library-cover:' + id;

export async function libraryCovers(ctx: Context, ids: string[]) {
  if (!ids.length) return new Map<string, string>();
  const rows = await ctx.db.$queryRaw<{ key: string; version: string }[]>`
    SELECT key, substr(value, 1, 16) AS version FROM Setting WHERE key IN (${Prisma.join(ids.map(coverKey))})
  `;
  return new Map(rows.map(({ key, version }) => {
    const id = key.slice('library-cover:'.length);
    return [id, '/api/libraries/' + id + '/cover?v=' + version];
  }));
}

export function libraryCoverRoutes(app: FastifyInstance, ctx: Context) {
  app.get('/api/libraries/:id/cover', async (request, reply) => {
    const account = user(request);
    const { id } = paramsId.parse(request.params);
    if (!await ctx.db.library.findFirst({ where: { id, ...libraryAccess(account) }, select: { id: true } })) throw new HttpError(404, 'Biblioteca no disponible.');
    const row = await ctx.db.setting.findUnique({ where: { key: coverKey(id) } });
    if (!row) throw new HttpError(404, 'Portada no disponible.');
    return reply.header('Cache-Control', 'private, max-age=3600').type('image/webp').send(Buffer.from(row.value.slice(17), 'base64'));
  });
  app.put('/api/libraries/:id/cover', { bodyLimit: 4_000_000 }, async (request, reply) => {
    admin(request);
    const { id } = paramsId.parse(request.params);
    if (!await ctx.db.library.findUnique({ where: { id }, select: { id: true } })) throw new HttpError(404, 'Biblioteca no disponible.');
    const { image } = z.object({ image: z.string().min(1).max(3_990_000).regex(/^[A-Za-z0-9+/]+={0,2}$/) }).strict().parse(request.body);
    const input = sharp(Buffer.from(image, 'base64'), { limitInputPixels: 30_000_000 });
    const format = await input.metadata().then(meta => meta.format, () => null);
    if (!format || !['jpeg', 'webp', 'png', 'heif', 'gif'].includes(format)) throw new HttpError(422, 'Usa una imagen JPEG, WebP, PNG, AVIF o GIF.');
    const bytes = await input.rotate().resize(960, 480, { fit: 'cover' }).webp({ quality: 84 }).toBuffer()
      .catch(() => { throw new HttpError(422, 'No se pudo abrir la imagen.'); });
    const key = coverKey(id);
    const value = randomBytes(8).toString('hex') + ':' + bytes.toString('base64');
    await ctx.db.setting.upsert({ where: { key }, create: { key, value }, update: { value } });
    return reply.code(204).send();
  });
  app.delete('/api/libraries/:id/cover', async (request, reply) => {
    admin(request);
    await ctx.db.setting.deleteMany({ where: { key: coverKey(paramsId.parse(request.params).id) } });
    return reply.code(204).send();
  });
}
