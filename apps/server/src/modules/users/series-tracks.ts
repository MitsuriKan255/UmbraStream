import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { HttpError, paramsId, user, type Context } from '../../context.js';
import { accessible } from '../media/catalog.js';

const track = z.object({ language: z.string().trim().min(1).max(24), label: z.string().trim().max(120) }).strict();
const tracks = z.object({
  audio: track.nullable(),
  subtitle: track.extend({ kind: z.enum(['forced', 'signs', 'full']) }).nullable()
}).strict();
export const seriesTrackPrefix = (accountId: string) => 'series-tracks:' + accountId + ':';

export function seriesTrackRoutes(app: FastifyInstance, ctx: Context) {
  async function keyFor(request: Parameters<typeof user>[0]) {
    const account = user(request);
    const { id } = paramsId.parse(request.params);
    if ((await accessible(ctx, account, id)).kind !== 'show') throw new HttpError(404, 'Serie no disponible.');
    return seriesTrackPrefix(account.id) + id;
  }
  app.get('/api/me/series/:id/tracks', async request => {
    const row = await ctx.db.setting.findUnique({ where: { key: await keyFor(request) } });
    if (!row) return { tracks: null };
    try {
      const saved = tracks.safeParse(JSON.parse(row.value));
      return { tracks: saved.success ? saved.data : null };
    } catch { return { tracks: null }; }
  });
  app.put('/api/me/series/:id/tracks', async request => {
    const key = await keyFor(request);
    const selected = tracks.parse(request.body);
    const value = JSON.stringify(selected);
    await ctx.db.setting.upsert({ where: { key }, create: { key, value }, update: { value } });
    return { tracks: selected };
  });
  app.delete('/api/me/series/:id/tracks', async (request, reply) => {
    await ctx.db.setting.deleteMany({ where: { key: await keyFor(request) } });
    return reply.code(204).send();
  });
}
