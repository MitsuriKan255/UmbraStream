import type { Prisma } from '@prisma/client';
import type { Context, User } from '../../context.js';
import { visible, withActivity } from './catalog.js';

const genresOf = (value: string) => value.split('|').filter(Boolean);
export async function recommendations(ctx: Context, account: User, dismissed: string[]) {
  const scope = visible(account);
  const history = await ctx.db.activity.findMany({
    where: { userId: account.id, media: { ...scope, kind: { in: ['movie', 'show', 'episode'] } },
      OR: [{ watched: true }, { position: { gt: 3 } }, { favorite: true }] },
    select: { favorite: true, watched: true, media: { select: { id: true, genres: true, parent: { select: { id: true, genres: true } } } } },
    orderBy: [{ updatedAt: 'desc' }, { mediaId: 'asc' }], take: 72
  });
  const weights = new Map<string, number>();
  const seen = new Set<string>();
  for (const row of history) {
    const title = row.media.parent ?? row.media;
    if (seen.has(title.id)) continue;
    seen.add(title.id);
    const genres = genresOf(title.genres);
    for (const genre of genres.length ? genres : genresOf(row.media.genres)) {
      weights.set(genre, (weights.get(genre) ?? 0) + (row.favorite ? 3 : row.watched ? 2 : 1));
    }
  }
  const favoriteGenres = [...weights].sort((a, b) => b[1] - a[1]).slice(0, 6).map(entry => entry[0]);
  const base: Prisma.MediaWhereInput = { ...scope, kind: { in: ['movie', 'show'] }, id: { notIn: dismissed },
    activity: { none: { userId: account.id, watched: true } } };
  const include = withActivity(account);
  const [saved, matches, discovery] = await Promise.all([
    ctx.db.media.findMany({ where: { ...base, activity: { ...base.activity, some: { userId: account.id, watchlist: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], include, take: 24 }),
    favoriteGenres.length ? ctx.db.media.findMany({ where: { ...base,
      OR: favoriteGenres.map(genre => ({ genres: { contains: '|' + genre + '|' } })) },
      orderBy: [{ rating: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }], include, take: 80 }) : [],
    ctx.db.media.findMany({ where: base, orderBy: [{ rating: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }], include, take: 24 })
  ]);
  const candidates = new Map([...saved, ...matches, ...discovery].map(item => [item.id, item]));
  return [...candidates.values()].map(item => {
    const genres = genresOf(item.genres);
    const affinity = genres.reduce((total, genre) => total + Math.min(weights.get(genre) ?? 0, 6), 0);
    const watchlist = !!item.activity[0]?.watchlist;
    const score = Math.min(affinity, 15) + (watchlist ? 14 : 0) + (item.rating ?? 5) - (seen.has(item.id) ? 5 : 0);
    return { item, score };
  }).sort((a, b) => b.score - a.score || b.item.createdAt.getTime() - a.item.createdAt.getTime() || a.item.id.localeCompare(b.item.id))
    .slice(0, 12).map(({ item }) => item);
}
