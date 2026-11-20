import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import sharp from 'sharp';
import { HttpError, id, paramsId, user, type Context } from '../../context.js';
import { checkedRoot, localText, openLocal, safePath } from '../libraries/files.js';
import { accessible } from '../media/catalog.js';
import { mediaVersion, versionFields } from '../media/versions.js';
import type { ArtworkKind, Metadata } from '../metadata/nfo.js';
import { hasArtworkIdentity, imageUrlsFor, savedArtworkPath } from '../metadata/artwork.js';
import { fanart } from '../metadata/fanart.js';
import { MetadataProviders, tmdbLogos } from '../metadata/providers.js';
import { execute, ffInput, type Technical } from '../scanning/probe.js';
import { capabilities, codecs, hasOutput, resolution } from '../transcode/profiles.js';
import { readLibraryOptions } from '../libraries/options.js';
import { imageSources } from '../libraries/option-values.js';
import { settings } from '../settings/values.js';
import type { Transcodes } from '../transcode/hls.js';
import { sendFile } from './range.js';
import { MediaExtras } from './extras.js';
import { source } from './source.js';
import type { PreviewCache } from '../maintenance/previews.js';
import { generatedVersions, getWork } from '../maintenance/records.js';
import { isLocalPlaybackAddress } from '../playback-progress/sessions.js';
import { shiftVtt } from './vtt.js';

const base = '/api/playback/';
const hlsId = z.string().regex(/^[a-f0-9]{40}$/);

function requestedVersion(query: unknown) { return z.object({ version: id.optional() }).parse(query).version; }
const versionQuery = (id: string) => '?version=' + id;

type Source = Awaited<ReturnType<typeof source>>;
async function captions(file: Source) {
  const embedded = (file.technical.subtitles ?? []).map(stream => ({
    key: 'i' + stream.index, label: stream.tags?.title || stream.tags?.language || 'Pista ' + stream.index,
    language: stream.tags?.language || 'und', index: stream.index,
    bitmap: ['hdmv_pgs_subtitle', 'dvd_subtitle'].includes(stream.codec_name ?? '')
  }));
  const folder = dirname(file.relativePath);
  const title = basename(file.relativePath, extname(file.relativePath));
  const files = await readdir(dirname(file.absolute), { withFileTypes: true }).catch(() => []);
  const external = files.filter(entry => entry.isFile() && /\.(vtt|srt|ass|ssa)$/i.test(entry.name) &&
    (basename(entry.name, extname(entry.name)) === title || entry.name.startsWith(title + '.')))
    .sort((a, b) => a.name.localeCompare(b.name)).slice(0, 30)
    .map(entry => {
      const suffix = basename(entry.name, extname(entry.name)).slice(title.length + 1);
      return { key: 'e' + createHash('sha256').update(entry.name).digest('hex').slice(0, 24),
        label: suffix || 'Subtítulos externos', language: /^[a-z]{2,3}(?:-[A-Z]{2})?(?=\.|$)/i.exec(suffix)?.[0] ?? 'und',
        path: join(folder, entry.name), styled: /\.(ass|ssa)$/i.test(entry.name) };
    });
  return [...external, ...embedded];
}

export function toVtt(text: string) {
  return 'WEBVTT\n\n' + text.replaceAll('\r\n', '\n')
    .replace(/^(\d{2}:\d{2}:\d{2}),(\d{3})(\s+-->\s+\d{2}:\d{2}:\d{2}),(\d{3})/gm, '$1.$2$3.$4');
}

const remoteHosts = new Set(['image.tmdb.org', 'static.tvmaze.com', 'coverartarchive.org', 'archive.org', 'assets.fanart.tv', 's4.anilist.co', 's3.anilist.co']);
function allowedArtwork(url: URL) {
  return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
    (remoteHosts.has(url.hostname) || url.hostname.endsWith('.archive.org'));
}

export async function remoteImage(input: string, timeout = 7000) {
  let url = new URL(input);
  for (let redirects = 0; redirects < 4; redirects++) {
    if (!allowedArtwork(url)) break;
    const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(timeout) });
    if (response.status >= 300 && response.status < 400 && response.headers.has('location')) {
      await response.body?.cancel();
      url = new URL(response.headers.get('location')!, url);
      if (url.protocol === 'http:' && (url.hostname === 'archive.org' || url.hostname.endsWith('.archive.org'))) url.protocol = 'https:';
      continue;
    }
    const limit = 8 * 1024 * 1024;
    if (!response.ok || !response.body || Number(response.headers.get('content-length')) > limit) {
      await response.body?.cancel();
      break;
    }
    const chunks: Uint8Array[] = [];
    let length = 0;
    const reader = response.body.getReader();
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) return Buffer.concat(chunks);
        length += value.length;
        if (length > limit) break;
        chunks.push(value);
      }
    } finally { if (length > limit) await reader.cancel(); }
    break;
  }
  throw new HttpError(404, 'Imagen no disponible.');
}

export function streamingRoutes(app: FastifyInstance, ctx: Context, transcodes: Transcodes, previews: PreviewCache) {
  const authorize = async (request: Parameters<typeof user>[0]) => {
    const account = user(request);
    const { id } = paramsId.parse(request.params);
    return { account, item: await accessible(ctx, account, id) };
  };
  const pendingArt = new Map<string, Promise<void>>();
  const missingLogos = new Map<string, number>();
  const imgDir = join(ctx.config.DATA_DIR, 'art');
  const extras = new MediaExtras(ctx);
  async function mediaTask(job: string, mediaId: string, accountId: string) {
    const task = transcodes.find(job);
    const file = await ctx.db.mediaFile.findUnique({ where: { id: task.fileId }, select: { mediaId: true } });
    if (file?.mediaId !== mediaId) {
      const generated = await getWork(ctx, task.fileId);
      if (generated?.mediaId !== mediaId || generated.owner && generated.owner !== accountId) throw new HttpError(404, 'Archivo no disponible.');
    }
    return task;
  }

  app.get('/api/playback/:id', async request => {
    const { item, account } = await authorize(request);
    const file = await source(ctx, item.id, requestedVersion(request.query), account.id);
    if (item.kind === 'photo') throw new HttpError(400, 'Abre la imagen desde su ficha.');
    const prefix = base + item.id;
    const fileCodecs = [file.technical.video, file.technical.audio].filter(Boolean);
    const original = file.generated ? await source(ctx, item.id, file.generated.sourceId) : file;
    const [{ video: policy }, support, extra, subtitles, versions, optimized] = await Promise.all([settings(ctx), capabilities(ctx), extras.read(original),
      captions(original), ctx.db.mediaFile.findMany({ where: { mediaId: item.id }, orderBy: { id: 'asc' }, select: versionFields }),
      generatedVersions(ctx, item.id)]);
    const version = versionQuery(file.id);
    const originalVersion = versionQuery(original.id);
    return {
      duration: file.duration, mime: file.mime, codecs: fileCodecs, direct: prefix + '/file' + version, fileId: file.id,
      progressVersion: original.id, generated: !!file.generated, versions: [...versions.map(candidate => mediaVersion(candidate)), ...optimized], chapters: extra.chapters,
      fonts: extra.fonts.map(font => prefix + '/fonts/' + font.index + originalVersion),
      preview: file.technical.video && file.duration ? prefix + '/preview' + originalVersion : null,
      bitrate: file.bitrate ?? null, local: isLocalPlaybackAddress(request.ip),
      height: file.technical.height ?? null, width: file.technical.width ?? null,
      video: file.technical.video ?? null, range: file.technical.range ?? null,
      outputCodecs: codecs.options.filter(codec => hasOutput(codec, policy, support)), maxResolution: policy.maxResolution,
      audio: (file.technical.audioTracks ?? []).map(track => ({
        index: track.index, label: track.tags?.title || track.tags?.language || 'Pista ' + track.index,
        language: track.tags?.language || 'und', codec: track.codec_name ?? null, channels: track.channels,
        default: Boolean(track.disposition?.default)
      })),
      subtitles: subtitles.map(track => {
        const src = prefix + '/subtitles/' + track.key + originalVersion;
        return { label: track.label, language: track.language, src,
          forced: 'index' in track ? extra.forced.includes(track.index) : /(?:^|[. -])(?:forced|forzados?)(?:$|[. -])/i.test(track.label),
          ...('bitmap' in track && track.bitmap ? { bitmap: track.index } : {}),
          ...(('styled' in track ? track.styled : extra.styled.includes(track.index)) ? { styled: src + '&format=ass' } : {}) };
      })
    };
  });

  app.get('/api/playback/:id/file', async (request, reply) => {
    const { item, account } = await authorize(request);
    const src = await source(ctx, item.id, requestedVersion(request.query), account.id);
    if (!/^(audio|video)\//.test(src.mime)) throw new HttpError(415, 'Utiliza la vista de imagen.');
    const opened = await openLocal(src.root.path, src.relativePath);
    if (Math.trunc(opened.info.mtimeMs) !== src.modifiedMs || BigInt(opened.info.size) !== src.size) {
      await opened.file.close();
      throw new HttpError(409, 'El archivo ha cambiado. Vuelve a escanear la biblioteca.');
    }
    return sendFile(request, reply, opened.file, opened.info.size, src.mime);
  });

  app.get('/api/playback/:id/subtitles/:track', async (request, reply) => {
    const { item } = await authorize(request);
    const { track } = z.object({ track: z.string().regex(/^(i\d{1,5}|e[a-f0-9]{24})$/) }).parse(request.params);
    const src = await source(ctx, item.id, requestedVersion(request.query));
    const { format, offset } = z.object({ format: z.literal('ass').optional(), offset: z.coerce.number().int().min(0).max(864000).default(0) }).parse(request.query);
    const text = (value: string) => format || !offset ? value : shiftVtt(value, offset);
    const caption = (await captions(src)).find(row => row.key === track);
    if (!caption || 'bitmap' in caption && caption.bitmap) throw new HttpError(404, 'Subtítulos de texto no disponibles.');
    if (format && !('styled' in caption ? caption.styled : (await extras.read(src)).styled.includes(caption.index))) {
      throw new HttpError(404, 'Subtítulos ASS no disponibles.');
    }
    if ('path' in caption && (!caption.styled || format)) {
      const txt = await localText(src.root.path, caption.path, 4 * 1024 * 1024);
      return reply.type(format ? 'text/plain; charset=utf-8' : 'text/vtt; charset=utf-8').send(text(/\.srt$/i.test(caption.path) ? toVtt(txt) : txt));
    }
    const input = 'path' in caption ? ['-protocol_whitelist', 'file,pipe', '-f', 'ass', '-i', await safePath(src.root.path, caption.path)] : ffInput(src.absolute);
    const codec = format ? 'ass' : 'webvtt';
    const output = await execute(ctx.config.FFMPEG_PATH, ['-nostdin', '-v', 'error', ...input,
      '-map', '0:' + ('index' in caption ? caption.index : 's:0'), '-c:s', codec, '-f', codec, 'pipe:1'],
    { maxBuffer: 4 * 1024 * 1024, timeout: 24000 }).catch(() => null);
    if (!output) throw new HttpError(422, 'No se pudo convertir esta pista a WebVTT.');
    return reply.type(format ? 'text/plain; charset=utf-8' : 'text/vtt; charset=utf-8').send(text(output.stdout));
  });

  app.get('/api/playback/:id/fonts/:index', { config: { rateLimit: { max: 80, timeWindow: '1 minute' } } }, async (request, reply) => {
    const { item } = await authorize(request);
    const { index } = z.object({ index: z.coerce.number().int().min(0).max(10000) }).parse(request.params);
    const src = await source(ctx, item.id, requestedVersion(request.query));
    const font = (await extras.read(src)).fonts.find(row => row.index === index);
    if (!font) throw new HttpError(404, 'Fuente no disponible.');
    const directory = await mkdtemp(join(ctx.config.DATA_DIR, 'subfont-'));
    const path = join(directory, 'font.' + font.extension);
    try {
      await execute(ctx.config.FFMPEG_PATH, ['-nostdin', '-v', 'error', '-dump_attachment:' + index, path, ...ffInput(src.absolute),
        '-t', '0', '-map', '0:V:0', '-c', 'copy', '-f', 'null', '-'], { timeout: 7500, maxBuffer: 256 * 1024 });
      if ((await stat(path)).size > 4 * 1024 * 1024) throw new Error();
      return reply.header('Cache-Control', 'private, max-age=600').type('font/' + font.extension).send(await readFile(path));
    } catch { throw new HttpError(404, 'Fuente no disponible.'); }
    finally { await rm(directory, { recursive: true, force: true }); }
  });

  app.get('/api/playback/:id/preview', { config: { rateLimit: { max: 90, timeWindow: '1 minute' } } }, async (request, reply) => {
    const { item } = await authorize(request);
    const { second } = z.object({ second: z.coerce.number().int().min(0).max(864000) }).parse(request.query);
    const src = await source(ctx, item.id, requestedVersion(request.query));
    const path = await previews.read(src, second);
    return reply.header('Cache-Control', 'private, max-age=1800').type('image/jpeg').send(createReadStream(path));
  });

  app.post('/api/playback/:id/hls', { config: { rateLimit: { max: 48, timeWindow: '1 minute' } } }, async (request, reply) => {
    const { item, account } = await authorize(request);
    const src = await source(ctx, item.id, requestedVersion(request.query), account.id);
    const options = z.object({ codec: z.union([codecs, z.literal('auto')]).optional(),
      supported: z.array(codecs).max(3).optional(), resolution: resolution.optional(), audio: z.number().int().min(0).max(1000).optional(),
      maxBitrate: z.number().min(1).max(80).optional(), sdr: z.boolean().optional(), surround: z.boolean().optional(),
      dialog: z.boolean().optional(), subtitle: z.number().int().min(0).max(10000).optional(),
      remux: z.boolean().optional(), offset: z.number().int().min(0).max(864000).default(0),
      consumer: z.string().regex(/^[a-f0-9]{32}$/).optional()
    }).strict().parse(request.body ?? {});
    const offset = src.duration ? Math.min(options.offset, Math.max(0, Math.floor(src.duration - 2))) : 0;
    const task = await transcodes.request(src, { ...options, subtitle: src.generated ? undefined : options.subtitle, offset, consumer: options.consumer && account.id + ':' + options.consumer });
    const prefix = base + item.id + '/hls/' + task.id;
    return reply.code(202).send({ status: prefix, manifest: prefix + '/master.m3u8' });
  });

  app.get('/api/playback/:id/hls/:job', async request => {
    const { item, account } = await authorize(request);
    const { job } = z.object({ job: hlsId }).parse(request.params);
    return transcodes.state(await mediaTask(job, item.id, account.id));
  });

  app.get('/api/playback/:id/hls/:job/*', async (request, reply) => {
    const { item, account } = await authorize(request);
    const { job, '*': name } = z.object({ job: hlsId,
      '*': z.string().regex(/^(master\.m3u8|v\d{1,2}\/(index\.m3u8|init_\d{1,2}\.mp4|seg\d{6,9}\.m4s))$/) }).parse(request.params);
    const task = await mediaTask(job, item.id, account.id);
    const { file: handle, info } = await openLocal(task.directory, name);
    transcodes.consume(task, name);
    return sendFile(request, reply, handle, info.size, name.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : name.endsWith('.mp4') ? 'video/mp4' : 'video/iso.segment');
  });

  app.get('/api/playback/:id/art/:kind', async (request, reply) => {
    const { item } = await authorize(request);
    const { kind } = z.object({ kind: z.enum(['poster','backdrop','logo','thumb','banner','original','still']) }).parse(request.params);
    const data = item.details as Metadata;
    const libraryOptions = await readLibraryOptions(ctx.db, item.libraryId);
    if (kind === 'original' && item.kind !== 'photo') throw new HttpError(404, 'Imagen no disponible.');
    const related = await (async () => {
      if (!['poster','still'].includes(kind) || !['album','gallery','show'].includes(item.kind)) return null;
      const relatedQuery = { where: { parentId: item.id, files: { some: {} } },
        orderBy: [{ season: 'asc' }, { episode: 'asc' }, { title: 'asc' }] as const,
        select: { id: true, updatedAt: true } };
      if (item.kind === 'show') {
        const episode = await ctx.db.media.findFirst({ ...relatedQuery, orderBy: [...relatedQuery.orderBy], where: { ...relatedQuery.where, season: { gt: 0 } } });
        if (episode) return episode;
      }
      return ctx.db.media.findFirst({ ...relatedQuery, orderBy: [...relatedQuery.orderBy] });
    })();
    const remote = { logo: data.logo, backdrop: item.backdrop, poster: item.artwork, thumb: data.thumb, banner: data.banner, original: null, still: null }[kind];
    const local = { logo: data.logoFile, backdrop: data.backdropFile, poster: data.artFile, thumb: data.thumbFile, banner: data.bannerFile, original: null, still: null }[kind];
    const fallbackEnabled = ['track', 'album'].includes(item.kind) ? libraryOptions.embeddedCover :
      ['photo', 'gallery'].includes(item.kind) || libraryOptions.frameFallback;
    const hasFallback = (kind === 'poster' || kind === 'original' || kind === 'still') && fallbackEnabled;
    const selection = (item.overrides as Metadata | null)?.imageSelections?.[kind as ArtworkKind];
    const episodePreview = kind === 'poster' && item.kind === 'episode';
    const usableArt = async (input: string | Buffer) => {
      const dimensions = await sharp(input, { limitInputPixels: 70_000_000 }).metadata().catch(() => null);
      return dimensions && ['jpeg', 'png', 'webp', 'gif', 'heif', 'avif'].includes(dimensions.format) &&
        (!episodePreview || dimensions.autoOrient.width >= dimensions.autoOrient.height * 1.2);
    };
    const localArt = async () => {
      if (local) {
        const root = await ctx.db.libraryRoot.findFirst({ where: { id: local.rootId, libraryId: item.libraryId } });
        if (root && await checkedRoot(ctx, root.path).catch(() => null) === root.path) {
          const path = await safePath(root.path, local.path).catch(() => null);
          if (path && await usableArt(path)) return path;
        }
      }
    };
    async function discoverLogo() {
      const library = await ctx.db.library.findUnique({ where: { id: item.libraryId }, select: { language: true, externalMetadata: true } });
      if (!library?.externalMetadata) return;
      const config = await settings(ctx);
      const mode = item.kind === 'show' ? 'tv' : 'movie';
      const key = createHash('sha256').update(JSON.stringify([item.id, item.updatedAt, library.language, libraryOptions.imageSources, config.tmdbToken, config.fanartKey, config.fanartPersonalKey])).digest('hex');
      if ((missingLogos.get(key) ?? 0) > Date.now()) return;
      for (const source of libraryOptions.imageSources ?? imageSources) {
        const logos = source === 'tmdb'
          ? (data.tmdbId ? await tmdbLogos(mode, data.tmdbId, config.tmdbToken, library.language).catch(() => [])
            : (await new MetadataProviders().tmdb(mode, data, library.language, config.tmdbToken).catch(() => ({} as Metadata))).images?.logo ?? [])
          : source === 'fanart' ? (await fanart(mode, data, library.language, config.fanartKey, config.fanartPersonalKey)
            .catch(() => ({} as Metadata))).images?.logo ?? [] : [];
        for (const logo of logos.slice(0, 3)) {
          const image = await remoteImage(logo.url, 3200).catch(() => null);
          if (image && await usableArt(image)) return image;
        }
      }
      if (missingLogos.size >= 300) missingLogos.delete(missingLogos.keys().next().value!);
      missingLogos.set(key, Date.now() + 3 * 60_000);
    }

    const buildImage = async (): Promise<Buffer | string> => {
      if (selection) {
        const saved = savedArtworkPath(ctx.config.DATA_DIR, selection.name);
        if (await stat(saved).then(file => file.isFile()).catch(() => false)) return saved;
      }
      if (!data.remoteImagesFirst) { const image = await localArt(); if (image) return image; }
      const remoteUrls = new Set([remote, ...imageUrlsFor(data, kind as ArtworkKind)]);
      for (const url of remoteUrls) if (url) {
        const image = await remoteImage(url, 3200).catch(() => null);
        if (image && await usableArt(image)) return image;
      }
      if (data.remoteImagesFirst) { const image = await localArt(); if (image) return image; }
      if (kind === 'logo' && ['movie', 'show'].includes(item.kind) && hasArtworkIdentity(data)) {
        const logo = await discoverLogo();
        if (logo) return logo;
      }
      if (!hasFallback) throw new HttpError(404, 'Imagen no disponible.');
      const src = await source(ctx, related?.id ?? item.id);
      if (src.mime.startsWith('image/')) return src.absolute;
      const tech = src.technical;
      const cover = kind === 'poster' && !episodePreview && tech.coverIndex !== undefined;
      if (!cover && !tech.video) throw new HttpError(404, 'Carátula no disponible.');
      const result = await execute(ctx.config.FFMPEG_PATH, ['-nostdin', '-v', 'error', '-threads', '2',
        ...(!cover ? ['-ss', String(Math.min(60, (src.duration ?? 10) * 0.1))] : []), ...ffInput(src.absolute),
        '-map', cover ? '0:' + tech.coverIndex : '0:V:0', '-frames:v', '1', '-vf', 'scale=640:-2',
        '-threads:v', '1', '-c:v','mjpeg','-f','image2pipe','pipe:1'],
      { encoding: 'buffer', maxBuffer: 3 * 1024 * 1024, timeout: 15000 }).catch(() => null);
      if (!result?.stdout.length) throw new HttpError(404, 'Miniatura no disponible.');
      return result.stdout;
    };
    const key = createHash('sha256').update(JSON.stringify([item.id, kind, item.updatedAt, related?.updatedAt, libraryOptions.imageSources, fallbackEnabled, ...(episodePreview ? [2] : [])])).digest('hex');
    const path = join(imgDir, key + (kind === 'logo' ? '.png' : '.jpg'));
    const exists = await stat(path).catch(() => null);
    if (!exists) {
      // Como mucho 8 imágenes a la vez; las demás esperan su turno en lugar de fallar.
      while (!pendingArt.has(key) && pendingArt.size >= 8) await Promise.race(pendingArt.values()).catch(() => undefined);
      let pending = pendingArt.get(key);
      if (!pending) {
        pending = (async () => {
          const input = await buildImage();
          await mkdir(imgDir, { recursive: true });
          const temporary = path + '.' + randomUUID();
          const image = sharp(input, { limitInputPixels: 70_000_000 }).rotate().resize({
            width: { original: 2560, backdrop: 1920, still: 900, poster: 480, logo: 960, thumb: 960, banner: 1440 }[kind],
            withoutEnlargement: true
          });
          try {
            const metadata = await image.metadata();
            if (!['jpeg','png','webp','gif','heif','avif'].includes(metadata.format)) throw new Error('Formato raster incompatible.');
            await (kind === 'logo' ? image.png() : image.jpeg({ quality: 84 })).toFile(temporary);
            await rename(temporary, path);
          } catch { throw new HttpError(404, 'No se pudo generar la imagen.'); }
          finally { await rm(temporary, { force: true }); }
        })();
        pendingArt.set(key, pending);
      }
      try { await pending; }
      finally { if (pendingArt.get(key) === pending) pendingArt.delete(key); }
    }
    return reply.type(kind === 'logo' ? 'image/png' : 'image/jpeg').send(createReadStream(path));
  });
}
