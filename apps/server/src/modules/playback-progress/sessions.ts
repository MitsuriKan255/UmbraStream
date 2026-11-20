import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { user, type Context } from '../../context.js';
import { accessible } from '../media/catalog.js';

const tabId = z.string().regex(/^[a-f0-9]{32}$/);
const report = z.object({
  tab: tabId, mediaId: z.uuid(), mode: z.enum(['direct', 'remux', 'transcode', 'offline']),
  codec: z.string().max(20).optional(), height: z.number().int().min(0).max(10000).optional(),
  engine: z.enum(['VideoToolbox', 'Intel Quick Sync', 'AMD AMF', 'CPU']).optional(), reason: z.string().max(200).optional(), paused: z.boolean(),
  position: z.number().min(0).max(864000), device: z.string().trim().min(1).max(80)
}).strict();
type Report = z.infer<typeof report>;
type Active = Omit<Report, 'tab'> & { id: string; account: string; title: string; updated: number };

export class PlaybackSessions {
  private active = new Map<string, Active>();
  private prune() {
    const cutoff = Date.now() - 27000;
    for (const [id, session] of this.active) if (session.updated < cutoff) this.active.delete(id);
  }
  list() {
    this.prune();
    return [...this.active.values()].sort((a, b) => b.updated - a.updated);
  }
  register(app: FastifyInstance, ctx: Context) {
    app.put('/api/me/playback-session', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (request, reply) => {
      const account = user(request);
      const { tab, ...playback } = report.parse(request.body);
      const id = account.id + ':' + tab;
      const item = await accessible(ctx, account, playback.mediaId);
      this.prune();
      if (this.active.size < 256 || this.active.has(id)) {
        this.active.set(id, { ...playback, id, title: item.title, account: account.name, updated: Date.now() });
      }
      return reply.code(204).send();
    });
    app.delete('/api/me/playback-session/:tab', async (request, reply) => {
      const account = user(request);
      const { tab } = z.object({ tab: tabId }).parse(request.params);
      this.active.delete(account.id + ':' + tab);
      return reply.code(204).send();
    });
  }
}

export function isLocalPlaybackAddress(address: string) {
  return /^(?:127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|169\.254\.|::1$|f[cd][0-9a-f]{2}:|fe[89ab][0-9a-f]:)/i
    .test(address.replace(/^::ffff:/i, ''));
}
