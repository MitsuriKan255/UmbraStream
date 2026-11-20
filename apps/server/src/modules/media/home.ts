import { Prisma } from '@prisma/client';
import { libraryAccess, type Context, type User } from '../../context.js';
import { recommendations } from './recommendations.js';
import { libraryCovers } from '../libraries/covers.js';
import { readPreferences } from '../users/preferences.js';
import { artFields, artworkLinks, libraryCover, mediaDto, visible, withActivity } from './catalog.js';
import { homeShelves } from './shelves.js';

export const topKinds = ['movie', 'show', 'album', 'gallery'];

async function recentByLibrary(ctx: Context, account: User, libraryIds: string[], hideWatched: boolean) {
  if (!libraryIds.length) return [];
  const unwatched = hideWatched ? Prisma.sql`AND NOT EXISTS (
    SELECT 1 FROM Activity a WHERE a.mediaId = m.id AND a.userId = ${account.id} AND a.watched = 1
  )` : Prisma.empty;
  const ranked = await ctx.db.$queryRaw<{ id: string; libraryId: string }[]>`
    WITH added AS (
      SELECT m.id, m.libraryId, MAX(m.createdAt, COALESCE((
        SELECT MAX(child.createdAt) FROM Media child WHERE child.parentId = m.id
      ), m.createdAt)) AS addedAt
      FROM Media m
      WHERE m.libraryId IN (${Prisma.join(libraryIds)})
        AND m.kind IN (${Prisma.join(topKinds)}) AND m.parentId IS NULL ${unwatched}
    ), ranked AS (
      SELECT id, libraryId, ROW_NUMBER() OVER (PARTITION BY libraryId ORDER BY addedAt DESC, id) AS position
      FROM added
    )
    SELECT id, libraryId FROM ranked WHERE position <= 16 ORDER BY libraryId, position
  `;
  if (!ranked.length) return [];
  const rows = await ctx.db.media.findMany({
    where: { id: { in: ranked.map(row => row.id) }, ...visible(account) }, include: withActivity(account)
  });
  const shows = rows.filter(row => row.kind === 'show').map(row => row.id);
  const counts = shows.length ? await ctx.db.media.groupBy({
    by: ['parentId'], where: { parentId: { in: shows }, kind: 'episode', files: { some: {} },
      activity: { none: { userId: account.id, watched: true } } },
    _count: { _all: true }
  }) : [];
  const remaining = new Map(counts.map(row => [row.parentId, row._count._all]));
  const items = rows.map(row => ({
    ...mediaDto(row), unplayedEpisodes: row.kind === 'show' ? remaining.get(row.id) ?? 0 : null
  }));
  const byId = new Map(items.map(item => [item.id, item]));
  const byLibrary = new Map<string, typeof items>();
  for (const { id, libraryId } of ranked) {
    const item = byId.get(id);
    if (!item) continue;
    const list = byLibrary.get(libraryId);
    if (list) list.push(item);
    else byLibrary.set(libraryId, [item]);
  }
  return libraryIds.flatMap(libraryId => {
    const items = byLibrary.get(libraryId);
    return items?.length ? [{ libraryId, items }] : [];
  });
}

export async function homeData(ctx: Context, account: User) {
  const prefs = await readPreferences(ctx, account.id);
  const where = visible(account);
  const include = withActivity(account);
  const unwatched = { activity: { none: { userId: account.id, watched: true } } };
  const active = { userId: account.id, position: { gt: 3 }, watched: false, playedAt: { not: null } };
  const sections = new Set(prefs.homeSections);
  const resumeFor = (kinds: string[]) => ctx.db.activity.findMany({
    where: { ...active, media: { ...where, kind: { in: kinds }, files: { some: {} },
      ...(kinds.includes('episode') && prefs.hiddenResume.length ? {
        id: { notIn: prefs.hiddenResume }, OR: [{ parentId: null }, { parentId: { notIn: prefs.hiddenResume } }]
      } : {}) } },
    orderBy: [{ playedAt: 'desc' }, { mediaId: 'asc' }], take: 12, include: { media: { include } }
  });
  const [resume, listening, recent, recommended, libraries, newEpisodes, history, pinned] = await Promise.all([
    sections.has('resume') ? resumeFor(['movie', 'episode']) : [],
    sections.has('listening') ? resumeFor(['track']) : [],
    prefs.featured ? ctx.db.media.findMany({ where: { ...where, ...(prefs.hideWatched ? unwatched : {}), id: { notIn: prefs.dismissedRecommendations }, kind: { in: topKinds } },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], include, take: 18 }) : [],
    (prefs.featured || sections.has('recommended')) ? recommendations(ctx, account, prefs.dismissedRecommendations) : [],
    ctx.db.library.findMany({ where: libraryAccess(account), select: {
      id: true, name: true, kind: true, language: true, externalMetadata: true,
      _count: { select: { items: { where: { kind: { in: topKinds } } } } },
      items: { where: { kind: { in: topKinds } }, take: 4, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], select: artFields }
    }, orderBy: [{ name: 'asc' }, { id: 'asc' }] }),
    sections.has('recentEpisodes') ? ctx.db.media.findMany({ where: { ...where, ...(prefs.hideWatched ? unwatched : {}), kind: 'episode', files: { some: {} } },
      orderBy: [{ createdAt: 'desc' }, { season: 'desc' }, { episode: 'desc' }], include, take: 14 }) : [],
    sections.has('nextUp') ? ctx.db.activity.findMany({ where: { userId: account.id, OR: [{ watched: true }, { position: { gt: 3 } }],
      ...(prefs.nextUpDays ? { updatedAt: { gte: new Date(Date.now() - prefs.nextUpDays * 86400000) } } : {}),
      media: { ...where, kind: 'episode', parentId: { not: null }, season: { not: null }, episode: { not: null } } },
      orderBy: [{ updatedAt: 'desc' }, { mediaId: 'asc' }], take: 100,
      select: { watched: true, media: { select: { parentId: true, season: true, episode: true } } } }) : [],
    homeShelves(ctx, account, prefs.savedShelves)
  ]);
  const positions = new Map(prefs.homeLibraryOrder.map((id, index) => [id, index]));
  libraries.sort((a, b) => (positions.get(a.id) ?? Infinity) - (positions.get(b.id) ?? Infinity));
  const covers = libraryCovers(ctx, libraries.map(library => library.id));
  const series = new Map<string, typeof history[number]>();
  for (const row of history) {
    const parent = row.media.parentId!;
    if (!series.has(parent)) series.set(parent, row);
  }
  const [upcoming, latest] = await Promise.all([
    Promise.all([...series.entries()].filter(([, row]) => row.watched).map(([parentId, { media }]) => ({ parentId, media }))
      .slice(0, 12).map(({ parentId, media }) => ctx.db.media.findFirst({
        where: { ...where, parentId, files: { some: {} }, OR: [{ season: media.season, episode: { gt: media.episode! } }, { season: { gt: media.season! } }],
          activity: { none: { userId: account.id, OR: [{ watched: true }, { position: { gt: 3 } }] } } },
        orderBy: [{ season: 'asc' }, { episode: 'asc' }, { id: 'asc' }], include
      }))),
    sections.has('recent') ? recentByLibrary(ctx, account, libraries.map(library => library.id), prefs.hideWatched) : []
  ]);
  const nextUp = upcoming.filter(item => item !== null);
  const parentIds = [...new Set([...resume.map(entry => entry.media), ...nextUp].flatMap(item => item.parentId ? [item.parentId] : []))];
  const parents = parentIds.length
    ? await ctx.db.media.findMany({ where: { id: { in: parentIds }, ...where }, select: artFields }) : [];
  const parentArt = new Map(parents.map(row => {
    const { thumb, backdrop } = artworkLinks(row);
    return [row.id, thumb ?? backdrop] as const;
  }));
  const playbackCard = (media: Parameters<typeof mediaDto>[0]) => {
    const item = mediaDto(media);
    return { ...item, wideArtwork: (media.parentId ? parentArt.get(media.parentId) : null) ?? item.thumb ?? item.backdrop };
  };
  const customs = await covers;
  return {
    pinned, resume: resume.map(entry => playbackCard(entry.media)), listening: listening.map(entry => playbackCard(entry.media)),
    nextUp: nextUp.map(playbackCard), recent: recent.map(mediaDto), recentEpisodes: newEpisodes.map(mediaDto),
    recommended: recommended.map(mediaDto), recentByLibrary: latest,
    libraries: libraries.map(({ items, ...library }) => ({ ...library, cover: customs.get(library.id) ?? libraryCover(items) }))
  };
}
