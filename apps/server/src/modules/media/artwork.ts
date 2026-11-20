import { createHash, randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, extname } from 'node:path';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Prisma } from '@prisma/client';
import sharp from 'sharp';
import { z } from 'zod';
import { admin, audit, HttpError, id, type Context } from '../../context.js';
import { readLibraryOptions } from '../libraries/options.js';
import { checkedRoot, safePath } from '../libraries/files.js';
import { artworkKinds, imageFilesFor, possibleArtworkFiles, savedArtworkPath } from '../metadata/artwork.js';
import type { ImageChoice, ImageSelection, LocalImage, Metadata } from '../metadata/nfo.js';
import { MetadataResolver } from '../metadata/resolve.js';
import { settings } from '../settings/values.js';
import { remoteImage } from '../streaming/routes.js';

const root = '/api/media/:id/artwork/:kind';
const maximum = 8 * 1024 * 1024;
const params = z.object({ id, kind: z.enum(artworkKinds) });
const choiceKey = z.string().regex(/^[a-f0-9]{32}$/);
const allLanguages = z.object({ languages: z.enum(['preferred', 'all']).default('preferred') });
const fingerprint = (option: ImageChoice) => createHash('sha256').update(JSON.stringify(option)).digest('hex').slice(0, 32);

async function raster(input: Buffer | string, width: number) {
  try {
    const image = sharp(input, { limitInputPixels: 48_000_000 });
    const data = await image.metadata();
    if (!['jpeg', 'png', 'webp', 'gif', 'heif', 'avif'].includes(data.format)) throw new Error();
    return await image.rotate().resize({ width, height: width * 1.5, fit: 'inside', withoutEnlargement: true }).webp({ quality: 88 }).toBuffer();
  } catch { throw new HttpError(422, 'La imagen no se puede abrir. Usa JPG, PNG, WebP, GIF, AVIF o HEIF.'); }
}

export function artworkRoutes(app: FastifyInstance, ctx: Context) {
  type Candidates = { metadata: Metadata; warnings: string[] };
  const remote = new Map<string, { expires: number; result: Promise<Candidates> }>();
  const displayed = new Map<string, { expires: number; byId: Map<string, ImageChoice> }>();
  async function load(request: FastifyRequest) {
    const account = admin(request);
    const { id: mediaId, kind } = params.parse(request.params);
    const item = await ctx.db.media.findUniqueOrThrow({ where: { id: mediaId }, include: { library: true } });
    if (!['movie', 'show', 'episode'].includes(item.kind)) throw new HttpError(422, 'Las imágenes se pueden editar en películas, series y episodios.');
    const details = item.details as Metadata;
    const overrides = item.overrides as Metadata | null;
    return { account, item, details, overrides, kind, languages: allLanguages.parse(request.query).languages };
  }
  type Entry = Awaited<ReturnType<typeof load>>;
  const displayKey = ({ item, kind, languages }: Entry) => item.id + ':' + kind + ':' + languages;

  async function localPath(libraryId: string, file: LocalImage) {
    const root = await ctx.db.libraryRoot.findFirst({ where: { id: file.rootId, libraryId } });
    if (root && await checkedRoot(ctx, root.path).catch(() => null) === root.path) return safePath(root.path, file.path).catch(() => undefined);
  }
  async function folderOptions({ details, item, kind }: Entry) {
    const found = imageFilesFor(details, kind);
    const showPath = item.kind === 'show' ? /^show:([^/]+)\/(.*)$/.exec(item.identity) : null;
    const file = item.kind !== 'show' ? await ctx.db.mediaFile.findFirst({ where: { mediaId: item.id }, orderBy: { id: 'asc' } }) : null;
    const prefix = file?.relativePath.slice(0, -extname(file.relativePath).length);
    const folder = showPath?.[2] || (prefix ? dirname(prefix) : '.');
    const rootId = showPath?.[1] ?? file?.rootId;
    const names = item.kind === 'episode' ? (kind === 'poster' && prefix ? ['-thumb.jpg','-thumb.png','-thumb.webp','.jpg','.png'].map(ext => prefix + ext) : [])
      : possibleArtworkFiles(kind, folder, prefix);
    const candidates = [...found, ...(rootId ? names.map(path => ({ rootId, path })) : [])];
    const choices = [...new Map(candidates.map(candidate => [candidate.rootId + '/' + candidate.path, candidate])).values()];
    const paths = await Promise.all(choices.map(file => localPath(item.libraryId, file)));
    return choices.filter((_, index) => paths[index]);
  }

  async function choices(entry: Entry) {
    const { item, details, overrides, kind, languages } = entry;
    const locals = folderOptions(entry);
    const options = await readLibraryOptions(ctx.db, item.libraryId);
    const sources = item.kind === 'episode' ? options.episodeImageSources : options.imageSources;
    const allowed = (source: string) => sources == null || sources.some(name => name === source);
    const key = JSON.stringify([item.id, languages, sources, item.title, overrides?.linkedTmdbId ?? details.tmdbId, details.imdbId, details.tvdbId, details.anilistId]);
    let current = remote.get(key);
    if (item.library.externalMetadata && item.kind !== 'episode' && (!current || current.expires < Date.now())) {
      if (remote.size >= 150) remote.delete(remote.keys().next().value!);
      const result = (async () => {
        const warnings: string[] = [];
        const config = await settings(ctx);
        if (!config.tmdbToken) warnings.push('Configura el token de TMDB en Administración → Metadatos.');
        if (!config.fanartKey && !config.fanartPersonalKey) warnings.push('Configura una clave de Fanart.tv en Administración → Metadatos.');
        const resolver = new MetadataResolver(ctx.config.DATA_DIR, config, item.library.language, options);
        const { artwork } = await resolver.collection(item.kind === 'show' ? 'tv' : 'movie', { ...details, title: details.title ?? item.title,
          tmdbId: overrides?.linkedTmdbId ?? details.tmdbId }, async lookup => {
          try { return await lookup(); }
          catch (error) { warnings.push(error instanceof Error ? error.message.slice(0, 180) : 'Un proveedor no respondió.'); return {}; }
        }, languages === 'all');
        return { metadata: artwork, warnings };
      })();
      current = { result, expires: Date.now() + 5 * 60_000 };
      remote.set(key, current);
    }
    const fetched = await current?.result;
    const images: ImageChoice[] = item.library.externalMetadata ? [...(fetched?.metadata.images?.[kind] ?? []), ...(details.images?.[kind] ?? [])].filter(image => allowed(image.source)) : [];
    const legacy = kind === 'poster' ? item.artwork : kind === 'backdrop' ? item.backdrop : details[kind];
    const source = details.provider;
    if (item.library.externalMetadata && legacy && source && allowed(source) && (source === 'tmdb' || source === 'tvmaze' || source === 'anilist') && !images.some(image => 'url' in image && image.url === legacy)) {
      images.push({ url: legacy, source });
    }
    for (const file of await locals) images.push({ source: 'folder', file });
    const language = item.library.language.split('-')[0];
    const preferred = (image: ImageChoice) => image.source === 'folder' || !image.language || [language, 'en'].includes(image.language);
    const matchingSources = new Set(images.filter(preferred).map(image => image.source));
    const filtered = images.filter(image => languages === 'all' || preferred(image) || (kind === 'logo' && !matchingSources.has(image.source)));
    const unique = [...new Map(filtered.map(image => [image.source === 'folder' ? image.file.rootId + '/' + image.file.path : image.url, image])).values()];
    const byId = new Map(unique.map(image => [fingerprint(image), image]));
    return { byId, warnings: item.library.externalMetadata ? fetched?.warnings ?? [] : ['Activa los proveedores externos de la biblioteca para consultar TMDB y Fanart.tv.'] };
  }

  async function option(entry: Entry, key: string) {
    const result = displayed.get(displayKey(entry));
    const value = result && result.expires > Date.now() ? result.byId.get(key) : undefined;
    if (!value || (value.source !== 'folder' && !entry.item.library.externalMetadata)) throw new HttpError(404, 'La imagen ya no está disponible. Vuelve a abrir el editor.');
    const input = value.source === 'folder' ? await localPath(entry.item.libraryId, value.file) : await remoteImage(value.url).catch(() => null);
    if (!input) throw new HttpError(404, 'No se pudo cargar esa imagen.');
    return { input, source: value.source };
  }

  async function save(entry: Entry, selection?: ImageSelection) {
    const { item, kind, account } = entry;
    const previous = await ctx.db.$transaction(async tx => {
      const record = await tx.media.findUniqueOrThrow({ where: { id: item.id }, select: { overrides: true } });
      const overrides = record.overrides as Metadata | null;
      const imageSelections = { ...overrides?.imageSelections };
      const previous = imageSelections[kind];
      if (selection) imageSelections[kind] = selection;
      else delete imageSelections[kind];
      await tx.media.update({ where: { id: item.id }, data: {
        overrides: { ...overrides, imageSelections, imageRevision: randomUUID() } as Prisma.InputJsonObject
      } });
      return previous;
    });
    if (previous) await rm(savedArtworkPath(ctx.config.DATA_DIR, previous.name), { force: true }).catch(() => undefined);
    await audit(ctx, account.username, 'media.artwork', item.title).catch(() => undefined);
  }

  app.get(root + '/options', { config: { rateLimit: { max: 24, timeWindow: '1 minute' } } }, async request => {
    const entry = await load(request);
    const { byId, warnings } = await choices(entry);
    if (displayed.size >= 160) displayed.delete(displayed.keys().next().value!);
    displayed.set(displayKey(entry), { byId, expires: Date.now() + 15 * 60_000 });
    const base = '/api/media/' + entry.item.id + '/artwork/' + entry.kind + '/options/';
    const items = [...byId].map(([id, image]) => ({ id, source: image.source,
      preview: base + id + '?languages=' + entry.languages,
      ...(image.source === 'folder' ? { name: basename(image.file.path) } : { language: image.language, width: image.width, height: image.height }) }));
    return { items, selected: entry.overrides?.imageSelections?.[entry.kind]?.source ?? null, warnings };
  });
  app.get(root + '/options/:choice', { config: { rateLimit: { max: 240, timeWindow: '1 minute' } } }, async (request, reply) => {
    const entry = await load(request);
    const { choice } = z.object({ choice: choiceKey }).parse(request.params);
    const { input } = await option(entry, choice);
    return reply.type('image/webp').header('Cache-Control', 'private, max-age=180').send(await raster(input, 400));
  });
  app.put(root, { bodyLimit: 11 * 1024 * 1024, config: { rateLimit: { max: 16, timeWindow: '1 minute' } } }, async (request, reply) => {
    const entry = await load(request);
    const body = z.union([z.object({ choice: choiceKey }).strict(), z.object({ image: z.base64().max(Math.ceil(maximum / 3) * 4) }).strict()]).parse(request.body);
    const upload = 'image' in body ? Buffer.from(body.image, 'base64') : null;
    if (upload && upload.length > maximum) throw new HttpError(413, 'El tamaño máximo es 8 MB.');
    const selected = 'choice' in body ? await option(entry, body.choice) : { input: upload!, source: 'upload' as const };
    const image = await raster(selected.input, 1920);
    const name = randomUUID() + '.webp';
    const path = savedArtworkPath(ctx.config.DATA_DIR, name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, image, { flag: 'wx' });
    try { await save(entry, { source: selected.source, name }); }
    catch (error) { await rm(path, { force: true }); throw error; }
    return reply.code(204).send();
  });
  app.delete(root, async (request, reply) => {
    await save(await load(request));
    return reply.code(204).send();
  });
}
