import { readFile, stat, statfs } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { admin, audit, publicUser, type Context } from '../../context.js';
import { projectRoot } from '../../config.js';
import { included, protectedScanPrefix } from '../scanning/queue.js';
import { capabilities, codecs, engines, resolution, testHardware } from '../transcode/profiles.js';
import type { PlaybackSessions } from '../playback-progress/sessions.js';
import type { Transcodes } from '../transcode/hls.js';
import { settings } from './values.js';
import { lanAccessKey, type NetworkAccess } from './network.js';
import { execute } from '../scanning/probe.js';
import { imdbIndexName } from '../metadata/imdb.js';

async function directoryStatus(path: string) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      stat(path).then(result => result.isDirectory() ? 'online' as const : 'offline' as const).catch(() => 'offline' as const),
      new Promise<'timeout'>(resolve => { timer = setTimeout(() => resolve('timeout'), 1100); })
    ]);
  } finally { clearTimeout(timer); }
}

export function settingsRoutes(app: FastifyInstance, ctx: Context, transcodes: Transcodes, playbackSessions: PlaybackSessions, network: NetworkAccess) {
  const version = readFile(join(projectRoot, 'package.json'), 'utf8').then(text => String(JSON.parse(text).version ?? '')).catch(() => '');
  let probe: { result: Promise<boolean>; expiresAt: number } | undefined;
  let importing: Promise<void> | undefined;
  let importError: string | null = null;
  const importSignal = new AbortController();
  const imdbStatus = async () => {
    const file = await stat(join(ctx.config.DATA_DIR, imdbIndexName)).catch(() => null);
    return { ready: Boolean(file?.isFile()), updatedAt: file?.mtime.toISOString() ?? null, importing: Boolean(importing), error: importError };
  };
  app.addHook('onClose', async () => { importSignal.abort(); await importing; });
  app.get('/api/admin/imdb', async request => { admin(request); return imdbStatus(); });
  app.post('/api/admin/imdb', async (request, reply) => {
    const account = admin(request);
    if (importing) return reply.code(202).send(await imdbStatus());
    const dev = import.meta.url.endsWith('.ts');
    const script = fileURLToPath(new URL(dev ? '../metadata/imdb-import.ts' : '../metadata/imdb-import.js', import.meta.url));
    importError = null;
    importing = execute(process.execPath, [...(dev ? ['--import', 'tsx'] : []), script, ctx.config.DATA_DIR], {
      signal: importSignal.signal, timeout: 900_000, maxBuffer: 128 * 1024
    }).then(() => undefined, error => {
      if (!importSignal.signal.aborted) {
        importError = 'No se pudo descargar o importar el catálogo de IMDb. Puedes volver a intentarlo.';
        request.log.warn({ code: error.code }, importError);
      }
    }).finally(() => { importing = undefined; });
    await audit(ctx, account.username, 'metadata.imdb', 'Se inició la actualización del índice local de IMDb.');
    return reply.code(202).send(await imdbStatus());
  });
  const libraryHealth = async () => {
    const libraries = await ctx.db.library.findMany({ select: { id: true, name: true, roots: { select: { path: true } },
      jobs: { orderBy: { createdAt: 'desc' }, take: 1, select: { id: true, status: true, errorCount: true,
        errors: { where: { message: { startsWith: protectedScanPrefix } }, take: 8, select: { file: true, message: true } } } } } });
    return Promise.all(libraries.map(async library => ({ id: library.id, name: library.name, scan: library.jobs[0] ?? null,
      roots: await Promise.all(library.roots.map(async root => ({ ...root, status: await directoryStatus(root.path) }))) })));
  };
  let checked: { expiresAt: number; promise: ReturnType<typeof libraryHealth> } | undefined;
  const view = async () => {
    if (!probe || probe.expiresAt < Date.now()) {
      probe = { expiresAt: Date.now() + 60000,
        result: execute(ctx.config.FFPROBE_PATH, ['-version'], { timeout: 3000 }).then(() => true, () => false) };
    }
    const [config, videoSupport, ffprobe] = await Promise.all([settings(ctx), capabilities(ctx), probe.result]);
    return { serverName: config.serverName, tmdbConfigured: Boolean(config.tmdbToken), musicbrainzContact: config.musicbrainzContact,
      fanartConfigured: Boolean(config.fanartKey), fanartPersonalConfigured: Boolean(config.fanartPersonalKey), anilistEnabled: config.anilistEnabled,
      imdbEnabled: config.imdbEnabled, artworkPriority: config.artworkPriority,
      scanIntervalMinutes: config.scanIntervalMinutes, ffmpeg: videoSupport.ffmpeg, ffprobe,
      video: config.video, videoSupport, tvmazeEnabled: config.tvmazeEnabled, metadataPriority: config.metadataPriority,
      transcodeConcurrency: ctx.config.TRANSCODE_CONCURRENCY, transcodeCacheGb: ctx.config.TRANSCODE_CACHE_GB, network: network.view() };
  };
  app.get('/api/admin/settings', async request => {
    admin(request);
    return view();
  });
  app.patch('/api/admin/settings', async request => {
    const account = admin(request);
    const changes = z.object({ tmdbToken: z.string().trim().max(1024).regex(/^[A-Za-z0-9._-]*$/).optional(),
      fanartKey: z.string().trim().max(128).regex(/^[A-Za-z0-9_-]*$/).optional(),
      fanartPersonalKey: z.string().trim().max(128).regex(/^[A-Za-z0-9_-]*$/).optional(), anilistEnabled: z.boolean().optional(), imdbEnabled: z.boolean().optional(),
      musicbrainzContact: z.string().trim().max(180).regex(/^[\x20-\x7E]*$/).optional(),
      scanIntervalMinutes: z.number().int().min(0).max(10080).optional(),
      serverName: z.string().trim().min(1).max(80).optional(),
      acceleration: engines.optional(), hardwareDecode: z.boolean().optional(), maxResolution: resolution.optional(),
      throttleSeconds: z.union([z.literal(0), z.number().int().min(60).max(240)]).optional(), softwareThreads: z.number().int().min(1).max(8).optional(), maxBitrate: z.number().min(1).max(80).optional(), adaptive: z.boolean().optional(), allowHevc: z.boolean().optional(),
      allowAv1: z.boolean().optional(), tvmazeEnabled: z.boolean().optional(), metadataPriority: z.enum(['local','provider']).optional(),
      artworkPriority: z.enum(['local','provider']).optional(), lanAccess: z.boolean().optional()
    }).strict().parse(request.body);
    await ctx.db.$transaction(Object.entries(changes).map(([key, item]) => ctx.db.setting.upsert({
      where: { key }, update: { value: String(item) }, create: { key, value: String(item) }
    })));
    if (changes.lanAccess !== undefined) network.set(changes.lanAccess);
    await audit(ctx, account.username, 'settings.update', changes.lanAccess === undefined ? 'Se actualizaron los ajustes del servidor.'
      : changes.lanAccess ? 'Se permitió el acceso desde la red local.' : 'Se desactivó el acceso desde la red local.');
    return view();
  });
  app.post('/api/admin/transcode/test', { config: { rateLimit: { max: 6, timeWindow: '1 minute' } } }, async request => {
    admin(request);
    const { codec } = z.object({ codec: codecs }).strict().parse(request.body);
    return testHardware(ctx, codec, (await settings(ctx)).video.acceleration);
  });
  app.get('/api/admin/dashboard', async request => {
    admin(request);
    const db = ctx.db;
    if (!checked || checked.expiresAt < Date.now()) {
      checked = { expiresAt: Date.now() + 20000, promise: libraryHealth() };
      checked.promise.catch(() => { checked = undefined; });
    }
    const work = transcodes.snapshot();
    const [config, media, libraries, users, sessions, jobs, activity, disk, health, encodingFiles] = await Promise.all([
      settings(ctx), db.media.groupBy({ by: ['kind'], _count: true }), db.library.count(), db.user.count({ where: { active: true } }),
      db.session.count({ where: { expiresAt: { gt: new Date() }, user: { active: true } } }),
      db.scanJob.findMany({ take: 5, orderBy: { createdAt: 'desc' }, include: included }),
      db.auditLog.findMany({ take: 6, orderBy: { id: 'desc' } }),
      statfs(ctx.config.DATA_DIR).catch(() => null), checked.promise,
      work.active.length ? db.mediaFile.findMany({ where: { id: { in: work.active.map(task => task.fileId) } },
        select: { id: true, media: { select: { id: true, title: true, parent: { select: { title: true } } } } } }) : []
    ]);
    return { name: config.serverName, version: await version, uptime: process.uptime(),
      counts: Object.fromEntries(media.map(row => [row.kind, row._count])), libraries, users, sessions, jobs, activity,
      storage: disk ? { capacity: disk.blocks * disk.bsize, available: disk.bavail * disk.bsize } : null,
      scheduledMinutes: config.scanIntervalMinutes, health, playbackSessions: playbackSessions.list(),
      transcodes: { limit: work.limit, active: work.active.map(({ fileId, ...task }) => {
        const media = encodingFiles.find(file => file.id === fileId)?.media;
        const title = media?.parent ? media.parent.title + ' · ' + media.title : media?.title;
        return { ...task, title: title ?? 'Contenido multimedia', mediaId: media?.id ?? null };
      }) } };
  });
  app.get('/api/admin/sessions', async request => {
    admin(request);
    const live = { expiresAt: { gt: new Date() } };
    const accounts = await ctx.db.user.findMany({ where: { active: true, sessions: { some: live } },
      select: { ...publicUser, _count: { select: { sessions: { where: live } } },
        sessions: { where: live, orderBy: { expiresAt: 'desc' }, take: 1, select: { expiresAt: true } } },
      orderBy: { name: 'asc' } });
    return accounts.map(({ sessions, _count, ...account }) => ({ ...account, count: _count.sessions, expiresAt: sessions[0]?.expiresAt }));
  });
  app.get('/api/admin/storage', async request => {
    admin(request);
    const roots = await ctx.db.libraryRoot.findMany({ select: { id: true, path: true, library: { select: { name: true } } } });
    return Promise.all(roots.map(async root => {
      const [disk, files] = await Promise.all([
        statfs(root.path).catch(() => null), ctx.db.mediaFile.aggregate({ where: { rootId: root.id }, _sum: { size: true }, _count: true })
      ]);
      return { ...root, capacity: disk ? disk.blocks * disk.bsize : null, available: disk ? disk.bavail * disk.bsize : null,
        indexed: Number(files._sum.size ?? 0), files: files._count };
    }));
  });
  app.get('/api/admin/logs', async request => {
    admin(request);
    const { limit } = z.object({ limit: z.coerce.number().int().min(1).max(200).default(100) }).parse(request.query);
    return ctx.db.auditLog.findMany({ orderBy: { id: 'desc' }, take: limit });
  });
}
