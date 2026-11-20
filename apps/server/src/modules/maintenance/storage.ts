import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { admin, type Context } from '../../context.js';
import type { PlaybackSessions } from '../playback-progress/sessions.js';
import type { Transcodes } from '../transcode/hls.js';
import type { MediaMaintenance } from './queue.js';
import { cacheFiles } from './cache-files.js';

const artwork = /^[a-f0-9]{64}\.(?:jpg|png)$/;
const clean = z.object({ category: z.enum(['artwork', 'previews', 'hls', 'optimized']) }).strict();

export function cacheStorageRoutes(app: FastifyInstance, ctx: Context, hls: Transcodes, work: MediaMaintenance, sessions: PlaybackSessions) {
  const art = join(ctx.config.DATA_DIR, 'art');
  app.get('/api/admin/storage/cache', async request => {
    admin(request);
    const [images, previews, video, copies] = await Promise.all([
      cacheFiles(art, artwork), work.previewUsage(), hls.storageUsage(), work.storageUsage()
    ]);
    return { artwork: images, previews, hls: video, ...copies };
  });
  app.post('/api/admin/storage/cache/clean', async request => {
    admin(request);
    switch (clean.parse(request.body).category) {
      case 'artwork': return cacheFiles(art, artwork, true);
      case 'previews': return work.clearPreviews();
      case 'hls': return hls.clearIdle(consumer => sessions.list().some(session => session.id === consumer));
      case 'optimized': return work.clearOptimized();
    }
  });
}
