import { dirname } from 'node:path';
import { Prisma } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { admin, audit, HttpError, id, paramsId, user, type Context } from '../../context.js';
import { genreStorage } from '../scanning/catalog.js';
import { mediaDto, visible, withActivity } from './catalog.js';
import { MetadataProviders, searchTmdb } from '../metadata/providers.js';
import { readLibraryOptions } from '../libraries/options.js';
import { settings } from '../settings/values.js';
import type { Metadata } from '../metadata/nfo.js';
import { hasArtworkIdentity } from '../metadata/artwork.js';
import { searchTitles } from './search.js';
import { mediaVersion, versionFields } from './versions.js';
import { homeData, topKinds } from './home.js';

const videoKinds = z.enum(['movie', 'show']);
const page = z.object({
  library: id.optional(), q: z.string().trim().max(120).optional(), genre: z.string().trim().min(1).max(80).optional(), kind: videoKinds.optional(),
  year: z.coerce.number().int().min(1800).max(3000).optional(), rating: z.coerce.number().min(0).max(10).optional(),
  seen: z.enum(['watched','unwatched']).optional(), sort: z.enum(['relevance','title','recent','rating']).optional(),
  offset: z.coerce.number().int().min(0).max(1000000).default(0), limit: z.coerce.number().int().min(1).max(1000).default(40)
}).strict();
const metadata = z.object({
  title: z.string().trim().min(1).max(240).optional(), overview: z.string().trim().max(12000).optional(),
  year: z.number().int().min(1800).max(3000).nullable().optional(),
  genres: z.array(z.string().trim().min(1).max(80)).max(30).optional(),
  rating: z.number().min(0).max(10).nullable().optional()
}).strict();

export function mediaRoutes(app: FastifyInstance, ctx: Context) {
  app.get('/api/media/:id/related', async request => {
    const account = user(request);
    const { id } = paramsId.parse(request.params);
    const item = await ctx.db.media.findFirst({ where: { id, ...visible(account) }, select: { kind: true, genres: true } });
    if (!item) throw new HttpError(404, 'Contenido no encontrado.');
    const genres = item.genres.split('|').filter(Boolean).slice(0, 12);
    if (!['show', 'movie'].includes(item.kind) || !genres.length) return [];
    const rows = await ctx.db.media.findMany({ where: { ...visible(account), id: { not: id }, kind: item.kind,
      OR: genres.map(genre => ({ genres: { contains: '|' + genre + '|' } })) },
      orderBy: [{ rating: 'desc' }, { title: 'asc' }, { id: 'asc' }], take: 48, include: withActivity(account) });
    const count = (value: string) => genres.filter(genre => value.includes('|' + genre + '|')).length;
    return rows.map(row => ({ row, score: count(row.genres) })).sort((a, b) => b.score - a.score).slice(0, 8).map(({ row }) => mediaDto(row));
  });
  app.get('/api/home', request => homeData(ctx, user(request)));

  app.get('/api/search', async request => {
    const account = user(request);
    const { q, kind } = z.object({ q: z.string().trim().max(120), kind: videoKinds.optional() }).strict().parse(request.query);
    const matches = await searchTitles(ctx.db, { ...visible(account), parentId: null, kind: kind ?? { in: videoKinds.options } }, q);
    return { total: matches.length, items: matches.slice(0, 7).map(({ id, title, kind, year }) => ({
      id, title, kind, year, artwork: '/api/playback/' + id + '/art/poster'
    })) };
  });

  app.get('/api/media', async request => {
    const account = user(request);
    const input = page.parse(request.query);
    const watched = { userId: account.id, watched: true };
    const where: Prisma.MediaWhereInput = {
      ...visible(account), parentId: null, libraryId: input.library,
      kind: input.kind ?? { in: input.q && !input.library ? videoKinds.options : topKinds },
      genres: input.genre ? { contains: '|' + input.genre.replace(/\|/g, '') + '|' } : undefined,
      year: input.year, rating: input.rating !== undefined ? { gte: input.rating } : undefined,
      activity: input.seen === 'watched' ? { some: watched } : input.seen === 'unwatched' ? { none: watched } : undefined
    };
    const include = withActivity(account);
    if (input.q) {
      const { items, total } = await ctx.db.$transaction(async tx => {
        const matches = await searchTitles(tx, where, input.q!, input.sort);
        const ids = matches.slice(input.offset, input.offset + input.limit).map(item => item.id);
        const rows = ids.length ? await tx.media.findMany({ where: { ...where, id: { in: ids } }, include }) : [];
        const byId = new Map(rows.map(row => [row.id, row]));
        return { items: ids.flatMap(id => byId.has(id) ? [mediaDto(byId.get(id)!)] : []), total: matches.length };
      });
      return { items, total, offset: input.offset };
    }
    const [items, total] = await ctx.db.$transaction([
      ctx.db.media.findMany({ where, include, skip: input.offset, take: input.limit,
        orderBy: [input.sort === 'title' ? { title: 'asc' } : input.sort === 'rating' ? { rating: 'desc' } : { createdAt: 'desc' }, { id: 'asc' }] }),
      ctx.db.media.count({ where })
    ]);
    return { items: items.map(mediaDto), total, offset: input.offset };
  });

  app.get('/api/media/options', async request => {
    const account = user(request);
    const { library } = z.object({ library: id.optional() }).strict().parse(request.query);
    const records = await ctx.db.media.findMany({ where: { ...visible(account), libraryId: library, kind: { in: topKinds } },
      distinct: ['year','genres'], select: { year: true, genres: true } });
    return {
      genres: [...new Set(records.flatMap(row => row.genres.split('|').filter(Boolean)))].sort((a, b) => a.localeCompare(b)),
      years: [...new Set(records.flatMap(row => row.year === null ? [] : [row.year]))].sort((a, b) => b - a)
    };
  });

  app.get('/api/media/:id', async request => {
    const account = user(request);
    const { id } = paramsId.parse(request.params);
    const { offset, limit, season } = z.object({
      offset: z.coerce.number().int().min(0).max(1000000).default(0),
      limit: z.coerce.number().int().min(1).max(200).default(100),
      season: z.union([z.literal('auto'), z.coerce.number().int().min(0).max(999)]).optional()
    }).parse(request.query);
    const include = withActivity(account);
    const row = await ctx.db.media.findFirst({ where: { id, ...visible(account) },
      include: { ...include, library: { select: { name: true, externalMetadata: true } }, _count: { select: { children: true } } } });
    if (!row) throw new HttpError(404, 'Contenido no encontrado.');
    const orderBy = [{ season: 'asc' }, { episode: 'asc' }, { title: 'asc' }, { id: 'asc' }] satisfies Prisma.MediaOrderByWithRelationInput[];
    const childrenWhere = { parentId: id, kind: { not: 'extra' } };
    const playable = { ...childrenWhere, kind: 'episode', files: { some: {} } } satisfies Prisma.MediaWhereInput;
    const [groups, progress] = row.kind === 'show' ? await Promise.all([
      ctx.db.media.groupBy({ by: ['season'], where: childrenWhere, _count: true, orderBy: { season: 'asc' } }),
      ctx.db.activity.findFirst({ where: { userId: account.id, position: { gt: 3 }, watched: false, media: playable },
        orderBy: [{ playedAt: 'desc' }, { updatedAt: 'desc' }], select: { media: { include } } })
    ]) : [[], null] as const;
    const counts = new Map<number, number>();
    for (const group of groups) counts.set(group.season ?? 0, (counts.get(group.season ?? 0) ?? 0) + group._count);
    const seasons = [...counts].map(([number, count]) => ({ number, count }));
    const selectedSeason = row.kind === 'show' && season !== undefined
      ? (typeof season === 'number' ? season : progress?.media.season ?? seasons.find(item => item.number > 0)?.number ?? seasons[0]?.number ?? null) : null;
    const where = selectedSeason === 0 ? { ...childrenWhere, OR: [{ season: 0 }, { season: null }] }
      : { ...childrenWhere, ...(selectedSeason === null ? {} : { season: selectedSeason }) };
    const continueItem = async () => {
      if (row.kind !== 'show') return null;
      if (progress) return progress.media;
      const unwatched = { ...playable, activity: { none: { userId: account.id, watched: true } } };
      for (const where of [{ ...unwatched, season: { gt: 0 } }, unwatched, playable]) {
        const episode = await ctx.db.media.findFirst({ where, include, orderBy });
        if (episode) return episode;
      }
      return null;
    };
    const [childRows, resume, files] = await Promise.all([
      row._count.children ? ctx.db.media.findMany({ where, include, orderBy, skip: offset, take: limit }) : [],
      continueItem(),
      row.files.length ? ctx.db.mediaFile.findMany({ where: { mediaId: id }, orderBy: { id: 'asc' }, select: versionFields }) : []
    ]);
    const next = row.kind === 'episode' && row.parentId && row.episode !== null && row.season !== null
      ? await ctx.db.media.findFirst({ where: { parentId: row.parentId, files: { some: {} }, OR: [{ season: row.season, episode: { gt: row.episode } }, { season: { gt: row.season } }], kind: 'episode' },
        orderBy: [{ season: 'asc' }, { episode: 'asc' }], select: { id: true, title: true } }) : null;
    const scoped = { ...visible(account), libraryId: row.libraryId };
    const editionCandidates = await (row.kind === 'movie' && row.year !== null ? ctx.db.media.findMany({
      where: { ...scoped, kind: 'movie', title: row.title, year: row.year, id: { not: id } },
      include, take: 16, orderBy: { title: 'asc' }
    }) : []);
    const editionItems = editionCandidates.map(mediaDto).filter(item => item.edition || (row.details as Metadata).edition);
    const primary = files[0];
    const movieExtras = row.kind === 'movie' && primary && dirname(primary.relativePath) !== '.' ? await ctx.db.media.findMany({
      where: { ...scoped, kind: 'extra', files: { some: { rootId: primary.rootId } }, details: { path: '$.extraFolder', equals: dirname(primary.relativePath) } }, include, take: 40
    }) : [];
    const showExtras = row.kind === 'show' ? await ctx.db.media.findMany({
      where: { ...scoped, parentId: row.id, kind: 'extra' }, include, take: 40
    }) : [];
    const extras = [...movieExtras, ...showExtras].map(mediaDto);
    const children = childRows.map(mediaDto);
    if (row.kind === 'album') children.sort((a, b) => (a.track ?? 9999) - (b.track ?? 9999) || a.title.localeCompare(b.title));
    const options = row.kind === 'show' ? await readLibraryOptions(ctx.db, row.libraryId) : undefined;
    return { ...mediaDto(row), libraryName: row.library.name, parent: row.parent, specialsName: options?.specialsName,
      extras, editions: editionItems,
      lookupLogo: row.library.externalMetadata && ['show', 'movie'].includes(row.kind) && hasArtworkIdentity(row.details as Metadata),
      children, childTotal: selectedSeason === null ? row._count.children : counts.get(selectedSeason) ?? 0, next,
      seasons, selectedSeason, continueItem: resume ? mediaDto(resume) : null,
      versions: files.map(file => mediaVersion(file, account.role === 'admin')) };
  });

  app.post('/api/media/:id/versions/:fileId/separate', async request => {
    const actor = admin(request);
    const { id: itemId, fileId } = z.object({ id, fileId: id }).parse(request.params);
    const detached = await ctx.db.$transaction(async tx => {
      const item = await tx.media.findUniqueOrThrow({ where: { id: itemId }, include: { files: { orderBy: { id: 'asc' } } } });
      const file = item.files.find(candidate => candidate.id === fileId);
      const remaining = item.files.find(candidate => candidate.id !== fileId);
      if (!file || !remaining || !['movie', 'episode'].includes(item.kind)) {
        throw new HttpError(409, 'La ficha debe tener al menos dos versiones para separarlas.');
      }
      if (await tx.scanJob.findUnique({ where: { activeKey: item.libraryId } })) throw new HttpError(409, 'Espera a que termine la tarea de la biblioteca.');
      const identity = file.rootId + '/' + file.relativePath;
      if (item.identity === identity) {
        await tx.media.update({ where: { id: item.id }, data: { identity: remaining.rootId + '/' + remaining.relativePath } });
      }
      const details = { ...(item.details as Prisma.JsonObject) };
      for (const field of ['artFile', 'backdropFile', 'logoFile', 'thumbFile', 'bannerFile', 'localImages']) delete details[field];
      const created = await tx.media.create({ data: {
        identity, libraryId: item.libraryId, kind: item.kind, parentId: item.parentId, title: item.title,
        year: item.year, season: item.season, episode: item.episode, overview: item.overview, genres: item.genres,
        rating: item.rating, artwork: item.artwork, backdrop: item.backdrop, details: details as Prisma.InputJsonObject,
        overrides: { keepSeparate: true }
      }, select: { id: true } });
      await tx.mediaFile.update({ where: { id: fileId }, data: { mediaId: created.id } });
      await tx.auditLog.create({ data: { actor: actor.username, action: 'media.separate', message: 'Se separó una versión de «' + item.title + '».' } });
      return created;
    });
    return detached;
  });

  async function identification(request: Parameters<typeof admin>[0]) {
    const account = admin(request);
    const { id } = paramsId.parse(request.params);
    const item = await ctx.db.media.findUniqueOrThrow({ where: { id }, include: { library: { select: { language: true, externalMetadata: true } } } });
    if (!['movie','show'].includes(item.kind)) throw new HttpError(422, 'Identifica la película o la serie completa.');
    if (!item.library.externalMetadata) throw new HttpError(409, 'Activa los proveedores externos en esta biblioteca.');
    const token = (await settings(ctx)).tmdbToken;
    if (!token) throw new HttpError(409, 'Configura el token de TMDB en Administración → Configuración.');
    return { account, item, token, mode: item.kind === 'show' ? 'tv' as const : 'movie' as const };
  }

  app.get('/api/media/:id/identify', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async request => {
    const { item, mode, token } = await identification(request);
    const { q } = z.object({ q: z.string().trim().min(1).max(240) }).strict().parse(request.query);
    return searchTmdb(mode, q, item.library.language, token)
      .catch(() => { throw new HttpError(502, 'No se pudo consultar TMDB. Comprueba el token y la conexión.'); });
  });

  app.put('/api/media/:id/identify', { config: { rateLimit: { max: 12, timeWindow: '1 minute' } } }, async request => {
    const { account, item, mode, token } = await identification(request);
    const { tmdbId } = z.object({ tmdbId: z.string().regex(/^\d{1,12}$/) }).strict().parse(request.body);
    const remote = await new MetadataProviders().tmdb(mode, { tmdbId }, item.library.language, token)
      .catch(() => { throw new HttpError(502, 'TMDB no pudo devolver la ficha. Comprueba el token y la conexión.'); });
    if (!remote.provider) throw new HttpError(404, 'TMDB no encontró ese identificador.');
    const record = await ctx.db.$transaction(async tx => {
      const current = await tx.media.findUniqueOrThrow({ where: { id: item.id } });
      const details = { ...(current.details as Metadata), ...remote };
      const overrides = { ...(current.overrides as Metadata | null), linkedTmdbId: tmdbId };
      const merged = { ...details, ...overrides };
      return tx.media.update({ where: { id: item.id }, data: {
        details: details as Prisma.InputJsonObject, overrides: overrides as Prisma.InputJsonObject, title: merged.title ?? current.title,
        rating: merged.rating ?? null, overview: merged.overview ?? null, year: merged.year ?? null, genres: genreStorage(merged.genres),
        artwork: details.artwork ?? null, backdrop: details.backdrop ?? null
      }, include: withActivity(account) });
    });
    await audit(ctx, account.username, 'media.identify', record.title);
    return mediaDto(record);
  });

  app.patch('/api/media/:id', async request => {
    const actor = admin(request);
    const { id } = paramsId.parse(request.params);
    const { reset, ...changes } = metadata.extend({ reset: z.boolean().optional() }).parse(request.body);
    const record = await ctx.db.$transaction(async tx => {
      const existing = await tx.media.findUniqueOrThrow({ where: { id } });
      const original = existing.details as Metadata;
      const stored = existing.overrides as Metadata | null;
      const previous = reset ? Object.fromEntries(Object.entries(stored ?? {}).filter(([key]) => ['keepSeparate', 'imageSelections', 'imageRevision'].includes(key))) : stored;
      const overrides = { ...previous, ...changes };
      const merged = { ...original, ...overrides };
      return tx.media.update({ where: { id }, data: {
        overrides: Object.keys(overrides).length ? overrides : Prisma.DbNull,
        title: merged.title ?? existing.title, year: merged.year ?? null, overview: merged.overview ?? null,
        rating: merged.rating ?? null, genres: genreStorage(merged.genres)
      }, include: withActivity(actor) });
    });
    await audit(ctx, actor.username, 'media.update', record.title);
    return mediaDto(record);
  });
}
