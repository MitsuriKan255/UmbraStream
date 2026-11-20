import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { paramsId, user, type Context } from '../../context.js';
import { accessible, mediaDto, visible, withActivity } from '../media/catalog.js';

export function watchlistRoutes(app: FastifyInstance, ctx: Context) {
  const names = z.enum(['watchlist','favorites','history']);
  app.get('/api/me/:collection', async request => {
    const account = user(request);
    const { collection } = z.object({ collection: names }).parse(request.params);
    const { offset, limit } = z.object({
      offset: z.coerce.number().int().min(0).max(1000000).default(0),
      limit: z.coerce.number().int().min(1).max(1000).default(40)
    }).parse(request.query);
    const where = { userId: account.id, media: visible(account), ...(collection === 'watchlist' ? { watchlist: true }
      : collection === 'favorites' ? { favorite: true } : { playedAt: { not: null } }) };
    const [rows, total] = await ctx.db.$transaction([
      ctx.db.activity.findMany({ where, skip: offset, take: limit, orderBy: [collection === 'history' ? { playedAt: 'desc' } : { updatedAt: 'desc' }, { mediaId: 'asc' }],
        include: { media: { include: withActivity(account) } } }),
      ctx.db.activity.count({ where })
    ]);
    return { items: rows.map(row => mediaDto(row.media)), total, offset };
  });

  app.patch('/api/me/media/:id', async request => {
    const account = user(request);
    const { id } = paramsId.parse(request.params);
    const body = z.object({ favorite: z.boolean().optional(), watchlist: z.boolean().optional(), watched: z.boolean().optional() }).strict()
      .refine(value => Object.keys(value).length > 0, 'Indica el cambio que quieres guardar.').parse(request.body);
    await accessible(ctx, account, id);
    const key = { userId: account.id, mediaId: id };
    const data = { ...body, ...(body.watched !== undefined ? { position: 0 } : {}) };
    return ctx.db.activity.upsert({ where: { userId_mediaId: key }, create: { ...key, ...data }, update: data });
  });
}
