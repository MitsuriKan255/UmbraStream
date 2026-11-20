import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { HttpError, paramsId, user, type Context } from '../../context.js';
import { accessible } from '../media/catalog.js';

export function progressRoutes(app: FastifyInstance, ctx: Context) {
  app.put('/api/me/progress/:id', async request => {
    const account = user(request);
    const { id } = paramsId.parse(request.params);
    const body = z.object({ position: z.number().min(0).max(864000), duration: z.number().min(0).max(864000),
      completed: z.boolean().default(false), started: z.boolean().default(false), recordedAt: z.number().int().min(0).optional(), version: z.uuid().optional() }).strict().parse(request.body);
    const item = await accessible(ctx, account, id);
    if (!['movie','episode','track','extra'].includes(item.kind)) throw new HttpError(400, 'Este elemento no guarda progreso.');
    const primary = await ctx.db.mediaFile.findFirst({ where: { mediaId: id, id: body.version }, orderBy: { id: 'asc' }, select: { duration: true } });
    if (!primary) throw new HttpError(404, 'Archivo no disponible.');
    const duration = primary.duration ?? body.duration;
    const position = duration > 0 ? Math.min(body.position, duration) : body.position;
    const ended = body.completed && duration > 0 && position >= duration - Math.max(2, duration * 0.05);
    const key = { userId: account.id, mediaId: id };
    const playedAt = new Date(Math.min(body.recordedAt ?? Date.now(), Date.now()));
    const data = { duration, position: ended ? 0 : position,
      ...(ended ? { watched: true } : body.started ? { watched: false } : {}), playedAt };
    if (body.recordedAt === undefined) return ctx.db.activity.upsert({ where: { userId_mediaId: key }, create: { ...key, ...data }, update: data });
    return ctx.db.$transaction(async tx => {
      const previous = await tx.activity.findUnique({ where: { userId_mediaId: key } });
      if (previous && previous.updatedAt >= playedAt) return previous;
      return tx.activity.upsert({ where: { userId_mediaId: key }, create: { ...key, ...data }, update: data });
    });
  });
}
