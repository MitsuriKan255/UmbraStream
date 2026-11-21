import Fastify, { LogController } from 'fastify';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import serve from '@fastify/static';
import { Prisma, PrismaClient } from '@prisma/client';
import { access, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { ZodError } from 'zod';
import { projectRoot, type Config } from './config.js';
import { HttpError } from './context.js';
import { authRoutes } from './modules/auth/routes.js';
import { userRoutes } from './modules/users/routes.js';
import { notificationRoutes } from './modules/users/notifications.js';
import { seriesTrackRoutes } from './modules/users/series-tracks.js';
import { preferencesRoutes } from './modules/users/preferences.js';
import { libraryRoutes } from './modules/libraries/routes.js';
import { mediaRoutes } from './modules/media/routes.js';
import { ScanQueue } from './modules/scanning/queue.js';
import { MediaMaintenance } from './modules/maintenance/queue.js';
import { cacheStorageRoutes } from './modules/maintenance/storage.js';
import { PreviewCache } from './modules/maintenance/previews.js';
import { Transcodes } from './modules/transcode/hls.js';
import { streamingRoutes } from './modules/streaming/routes.js';
import { artworkRoutes } from './modules/media/artwork.js';
import { watchlistRoutes } from './modules/watchlist/routes.js';
import { PlaybackSessions } from './modules/playback-progress/sessions.js';
import { progressRoutes } from './modules/playback-progress/routes.js';
import { settingsRoutes } from './modules/settings/routes.js';
import { BackupService, backupRoutes } from './modules/settings/backups.js';
import { NetworkAccess } from './modules/settings/network.js';
import { settings } from './modules/settings/values.js';
import { jellyfinRoutes } from './modules/integrations/jellyfin.js';
import { episodeReviewRoutes } from './modules/scanning/episode-review.js';
import { metadataReviewRoutes } from './modules/settings/review.js';

export async function createApp(config: Config, options: { logger?: boolean; static?: boolean } = {}) {
  const db = new PrismaClient({ datasourceUrl: config.DATABASE_URL });
  const ctx = { config, db };
  const app = Fastify({ logger: options.logger ?? true, logController: new LogController({ disableRequestLogging: true }), bodyLimit: 128 * 1024 });
  const queue = new ScanQueue(ctx);
  const transcodes = new Transcodes(ctx);
  const playbackSessions = new PlaybackSessions();
  const previews = new PreviewCache(ctx);
  const maintenance = new MediaMaintenance(ctx, playbackSessions, transcodes, previews);
  const network = new NetworkAccess(ctx);
  const backups = new BackupService(ctx);
  network.register(app);
  app.addHook('onClose', async () => {
    backups.close();
    await Promise.allSettled([queue.close(), transcodes.close(), maintenance.close()]);
    await db.$disconnect();
  });
  app.addHook('onRequest', async (request, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff').header('X-Frame-Options', 'DENY')
      .header('Referrer-Policy', 'no-referrer');
    if (request.url.startsWith('/api/')) reply.header('Cache-Control', 'private, no-store');
    else reply.header('Content-Security-Policy',
      "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' blob:; connect-src 'self'; worker-src 'self' blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
  });
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof HttpError) return reply.code(error.statusCode).send({ message: error.message });
    if (error instanceof ZodError) return reply.code(400).send({ message: error.issues.map(issue => {
      const label = issue.path.join('.');
      return (label ? label + ': ' : '') + (issue.code === 'invalid_type' ? 'Campo ausente o con un tipo no válido.' : issue.message);
    }).slice(0, 3).join(' ') });
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === 'P2025') return reply.code(404).send({ message: 'El registro solicitado no existe.' });
      if (['P2002','P2003','P2034'].includes(error.code)) return reply.code(409).send({ message: 'La operación entra en conflicto con otro registro o cambio.' });
    }
    const status = (error as { statusCode?: number }).statusCode;
    if (status === 429) return reply.code(429).send({ message: 'Demasiadas solicitudes. Espera un minuto e inténtalo de nuevo.' });
    if (status && status < 500) return reply.code(status).send({ message: 'Solicitud no válida (' + status + ').' });
    request.log.error({ kind: error instanceof Error ? error.name : 'Unknown', route: request.routeOptions.url }, 'Error de servidor');
    return reply.code(500).send({ message: 'Ocurrió un error interno. Consulta los logs del servidor.' });
  });
  await app.register(cookie);
  await app.register(rateLimit, { global: false });
  // El nombre lo usa UmbraStream Player para mostrar los servidores guardados.
  app.get('/api/health', async () => ({ service: 'novastream', name: await settings(ctx).then(value => value.serverName, () => 'UmbraStream') }));
  authRoutes(app, ctx);
  userRoutes(app, ctx);
  preferencesRoutes(app, ctx);
  seriesTrackRoutes(app, ctx);
  notificationRoutes(app, ctx);
  libraryRoutes(app, ctx, queue);
  mediaRoutes(app, ctx);
  watchlistRoutes(app, ctx);
  progressRoutes(app, ctx);
  playbackSessions.register(app, ctx);
  settingsRoutes(app, ctx, transcodes, playbackSessions, network);
  backupRoutes(app, ctx, backups);
  metadataReviewRoutes(app, ctx);
  jellyfinRoutes(app, ctx);
  episodeReviewRoutes(app, ctx);
  maintenance.register(app);
  cacheStorageRoutes(app, ctx, transcodes, maintenance, playbackSessions);
  streamingRoutes(app, ctx, transcodes, previews);
  artworkRoutes(app, ctx);

  const web = join(projectRoot, 'apps/web/dist');
  const hasWeb = options.static !== false && await access(join(web, 'index.html')).then(() => true, () => false);
  if (hasWeb) {
    await app.register(serve, { root: web, wildcard: false, dotfiles: 'deny', index: false });
    app.setNotFoundHandler((request, reply) => {
      if (['GET','HEAD'].includes(request.method) && !request.url.startsWith('/api/') && request.headers.accept?.includes('text/html')) {
        return reply.header('Cache-Control', 'no-cache').sendFile('index.html');
      }
      return reply.code(404).send({ message: 'Ruta no encontrada.' });
    });
  } else app.setNotFoundHandler((_request, reply) => reply.code(404).send({ message: 'Ruta no encontrada.' }));
  try {
    await mkdir(config.DATA_DIR, { recursive: true });
    await db.$connect();
    await network.load();
    await db.$queryRawUnsafe('PRAGMA journal_mode = WAL');
    await queue.start();
    await transcodes.start();
    await maintenance.start();
    backups.start();
  } catch (error) {
    await app.close();
    throw error;
  }
  return app;
}
