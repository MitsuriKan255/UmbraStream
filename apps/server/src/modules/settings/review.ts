import { Prisma } from '@prisma/client';
import { dirname, join, relative } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { admin, audit, HttpError, paramsId, type Context } from '../../context.js';
import { checkedRoot, safePath } from '../libraries/files.js';
import { anilist } from '../metadata/anilist.js';
import { mergeMetadata, possibleArtworkFiles } from '../metadata/artwork.js';
import { fanart } from '../metadata/fanart.js';
import { imdbMetadata } from '../metadata/imdb.js';
import { readNfo, type Metadata } from '../metadata/nfo.js';
import { tmdbLogos } from '../metadata/providers.js';
import { MetadataResolver } from '../metadata/resolve.js';
import { Tvmaze } from '../metadata/tvmaze.js';
import { genreStorage } from '../scanning/catalog.js';
import { stem } from '../scanning/names.js';
import { settings } from './values.js';

const filter = z.enum(['all', 'logo', 'overview', 'identity']);
const providers = z.enum(['tmdb', 'imdb', 'anilist', 'fanart', 'tvmaze']);
const logoGap = Prisma.sql`m.kind IN ('show','movie') AND NULLIF(json_extract(m.details,'$.logo'),'') IS NULL
  AND json_extract(m.details,'$.logoFile') IS NULL AND json_extract(m.overrides,'$.imageSelections.logo') IS NULL`;
const overviewGap = Prisma.sql`NULLIF(TRIM(m.overview),'') IS NULL`;
const identityGap = Prisma.sql`COALESCE(json_extract(m.details,'$.tmdbId'), json_extract(m.details,'$.imdbId'),
  json_extract(m.details,'$.tvdbId'), json_extract(m.details,'$.anilistId'), json_extract(m.details,'$.tvmazeId')) IS NULL`;

export function metadataReviewRoutes(app: FastifyInstance, ctx: Context) {
  app.get('/api/admin/metadata/review', async request => {
    admin(request);
    const { issue, offset } = z.object({ issue: filter.default('all'), offset: z.coerce.number().int().min(0).max(1_000_000).default(0) }).parse(request.query);
    const where = { all: Prisma.sql`(${logoGap}) OR (${overviewGap}) OR (${identityGap})`, logo: logoGap, overview: overviewGap, identity: identityGap }[issue];
    const [items, rows] = await Promise.all([
      ctx.db.$queryRaw<{ id: string; title: string; library: string; kind: string; provider: string | null; logo: number; overview: number; identity: number }[]>`
        SELECT m.id, m.title, l.name AS library, m.kind, json_extract(m.details,'$.provider') AS provider,
          (${logoGap}) AS logo, (${overviewGap}) AS overview, (${identityGap}) AS identity
        FROM "Media" m JOIN "Library" l ON m."libraryId" = l.id
        WHERE m.kind IN ('show', 'movie') AND (${where})
        ORDER BY m.title COLLATE NOCASE, m.id LIMIT 24 OFFSET ${offset}`,
      ctx.db.$queryRaw<{ total: bigint; logo: bigint; overview: bigint; identity: bigint }[]>`
        SELECT COUNT(CASE WHEN (${where}) THEN 1 END) AS total,
          COUNT(CASE WHEN (${logoGap}) THEN 1 END) AS logo,
          COUNT(CASE WHEN (${overviewGap}) THEN 1 END) AS overview,
          COUNT(CASE WHEN (${identityGap}) THEN 1 END) AS identity FROM "Media" m WHERE m.kind IN ('show', 'movie')`
    ]);
    return { items: items.map(({ logo, overview, identity, ...item }) => ({ ...item, issues: [
      ...(logo ? ['logo'] : []), ...(overview ? ['overview'] : []), ...(identity ? ['identity'] : [])
    ] })), counts: Object.fromEntries(Object.entries(rows[0]).map(([key, value]) => [key, Number(value)])), offset };
  });

  app.get('/api/admin/metadata/providers', async request => {
    admin(request);
    const config = await settings(ctx);
    return { tmdb: Boolean(config.tmdbToken), imdb: config.imdbEnabled && Boolean(imdbMetadata(ctx.config.DATA_DIR, 'tv', { imdbId: 'tt0903747' }).imdbId),
      anilist: config.anilistEnabled, fanart: Boolean(config.fanartKey || config.fanartPersonalKey), tvmaze: config.tvmazeEnabled };
  });

  app.post('/api/admin/metadata/probe', { config: { rateLimit: { max: 16, timeWindow: '1 minute' } } }, async request => {
    admin(request);
    const { provider } = z.object({ provider: providers }).strict().parse(request.body);
    const config = await settings(ctx);
    try {
      switch (provider) {
        case 'tmdb':
          if (!config.tmdbToken) throw new HttpError(409, 'Configura el token de TMDB primero.');
          if (!(await tmdbLogos('tv', '1396', config.tmdbToken, 'en')).length) throw new Error();
          break;
        case 'fanart':
          if (!config.fanartKey && !config.fanartPersonalKey) throw new HttpError(409, 'Configura una clave de Fanart.tv primero.');
          if (!(await fanart('tv', { tvdbId: '81189' }, 'en', config.fanartKey, config.fanartPersonalKey)).artworkProvider) throw new Error();
          break;
        case 'imdb':
          if (!config.imdbEnabled || !imdbMetadata(ctx.config.DATA_DIR, 'tv', { imdbId: 'tt0903747' }).imdbId) throw new HttpError(409, 'Activa y descarga el catálogo local de IMDb.');
          break;
        case 'anilist':
          if (!config.anilistEnabled) throw new HttpError(409, 'Activa AniList en Metadatos.');
          if (!(await anilist('tv', { title: 'Death Note', anilistId: '1535' })).anilistId) throw new Error();
          break;
        case 'tvmaze':
          if (!config.tvmazeEnabled) throw new HttpError(409, 'Activa TVmaze en Metadatos.');
          if (!((await new Tvmaze().show({ imdbId: 'tt0903747' })) as Metadata).tvmazeId) throw new Error();
      }
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(502, error instanceof Error && error.message ? error.message : 'El proveedor no devolvió la ficha de prueba.');
    }
    return { ok: true };
  });

  app.post('/api/admin/metadata/:id/refresh', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async request => {
    const actor = admin(request);
    const { id } = paramsId.parse(request.params);
    const { part } = z.object({ part: z.enum(['metadata', 'logo']) }).strict().parse(request.body);
    const item = await ctx.db.media.findUniqueOrThrow({ where: { id }, include: { library: { include: { roots: true } },
      files: { orderBy: { id: 'asc' }, take: 1 } } });
    if (!['movie', 'show'].includes(item.kind)) throw new HttpError(422, 'Selecciona una película o serie.');
    const active = { activeKey: item.libraryId };
    if (await ctx.db.scanJob.findUnique({ where: active })) throw new HttpError(409, 'Espera a que termine el escaneo de esta biblioteca.');
    const data = item.details as Metadata;
    const match = item.kind === 'show' ? /^show:([^/]+)\/(.*)$/.exec(item.identity) : null;
    const file = item.files[0];
    const root = item.library.roots.find(root => root.id === (match?.[1] ?? file?.rootId));
    const prefix = item.kind === 'movie' && file ? stem(file.relativePath) : undefined;
    const folder = match?.[2] ?? (prefix ? dirname(prefix) : '');
    const available = root && await checkedRoot(ctx, root.path).catch(() => null) === root.path;
    let local: Metadata = {};
    let localLogo: Metadata['logoFile'];
    if (root && available) {
      if (part === 'metadata') local = await readNfo(root.path, prefix ? prefix + '.nfo' : join(folder, 'tvshow.nfo')).catch(() => ({}));
      if (part === 'logo') {
        for (const path of possibleArtworkFiles('logo', folder, prefix)) {
          const valid = await safePath(root.path, path).catch(() => null);
          if (valid) { localLogo = { rootId: root.id, path: relative(root.path, valid) }; break; }
        }
      }
    }
    const config = await settings(ctx);
    const pinned = (item.overrides as Metadata | null)?.linkedTmdbId;
    const input = { ...mergeMetadata(local, data), title: local.title ?? item.title, ...(pinned ? { tmdbId: pinned } : {}) };
    const warnings: string[] = [];
    const result = item.library.externalMetadata
      ? await new MetadataResolver(ctx.config.DATA_DIR, config, item.library.language).collection(item.kind === 'show' ? 'tv' : 'movie', input, async call => {
        try { return await call(); }
        catch (error) { warnings.push(error instanceof Error ? error.message : 'No se pudo consultar el proveedor.'); return {}; }
      })
      : { remote: {} as Metadata, artwork: {} as Metadata };
    const update = config.metadataPriority === 'provider' || pinned ? mergeMetadata(result.remote, local) : mergeMetadata(local, result.remote);
    const textFields = ['title','overview','originalTitle','year','date','genres','rating','cast','director','provider','tmdbId','imdbId','tvdbId','anilistId','tvmazeId'] as const;
    const changes = part === 'logo' ? {
      ...(result.artwork.logo ? { logo: result.artwork.logo } : {}),
      ...(localLogo ? { logoFile: localLogo } : {}),
    } : Object.fromEntries(textFields.filter(field => update[field] !== undefined).map(field => [field, update[field]]));
    if (!Object.keys(changes).length) {
      return { changed: false, message: warnings[0] ?? (part === 'logo' ? 'No se encontró un logotipo para este título.' : 'No se encontraron metadatos para este título.') };
    }
    await ctx.db.$transaction(async tx => {
      if (await tx.scanJob.findUnique({ where: active })) throw new HttpError(409, 'Espera a que termine el escaneo de esta biblioteca.');
      const current = await tx.media.findUniqueOrThrow({ where: { id } });
      const details = { ...(current.details as Metadata), ...changes };
      if (part === 'logo' && result.artwork.images?.logo) details.images = { ...details.images, logo: result.artwork.images.logo };
      const merged = { ...details, ...(current.overrides as Metadata | null) };
      await tx.media.update({ where: { id }, data: {
        details: JSON.parse(JSON.stringify(details)) as Prisma.InputJsonObject,
        ...(part === 'metadata' ? { title: merged.title ?? current.title, overview: merged.overview ?? null, year: merged.year ?? null,
          rating: merged.rating ?? null, genres: genreStorage(merged.genres) } : {})
      } });
    });
    await audit(ctx, actor.username, 'metadata.refresh', (part === 'logo' ? 'Logotipo de ' : 'Ficha de ') + item.title).catch(() => undefined);
    return { changed: true, message: part === 'logo' ? 'Logotipo actualizado.' : 'Metadatos actualizados.' };
  });
}
