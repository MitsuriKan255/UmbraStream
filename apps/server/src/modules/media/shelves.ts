import { Prisma } from '@prisma/client';
import { mediaDto, visible, withActivity } from './catalog.js';
import type { Context, User } from '../../context.js';
import type { SavedShelf } from '../users/preferences.js';

export async function homeShelves(ctx: Context, account: User, rows: SavedShelf[]) {
  const result = await Promise.all(rows.map(async shelf => {
    const rules: Prisma.Sql[] = [
      shelf.kind === 'all' ? Prisma.sql`m.kind IN ('movie','show')`
        : shelf.kind === 'special' ? Prisma.sql`m.kind = 'episode' AND m.season = 0` : Prisma.sql`m.kind = ${shelf.kind}`
    ];
    if (account.role === 'guest') rules.push(Prisma.sql`EXISTS (SELECT 1 FROM "LibraryGrant" g WHERE g."libraryId"=m."libraryId" AND g."userId"=${account.id})`);
    if (shelf.library) rules.push(Prisma.sql`m."libraryId" = ${shelf.library}`);
    if (shelf.genre) {
      const genres = shelf.genre === 'Animación' ? ['animación', 'animation', 'anime'] : [shelf.genre.toLowerCase()];
      rules.push(Prisma.sql`(${Prisma.join(genres.map(genre => Prisma.sql`instr(lower(m.genres), ${'|' + genre + '|'}) > 0`), ' OR ')})`);
    }
    if (shelf.unwatched) rules.push(Prisma.sql`NOT EXISTS (SELECT 1 FROM "Activity" a WHERE a."mediaId"=m.id AND a."userId"=${account.id} AND a.watched=1)`);
    if (shelf.uhd) rules.push(Prisma.sql`EXISTS (SELECT 1 FROM "Media" source JOIN "MediaFile" f ON f."mediaId"=source.id
      WHERE (source.id = m.id OR source."parentId" = m.id) AND CAST(json_extract(f.technical,'$.height') AS INTEGER) >= 2160)`);
    const order = { recent: Prisma.sql`m."createdAt" DESC`, title: Prisma.sql`m.title COLLATE NOCASE`, rating: Prisma.sql`m.rating DESC, m.title COLLATE NOCASE` }[shelf.order];
    const matches = await ctx.db.$queryRaw<{ id: string }[]>`
      SELECT m.id FROM "Media" m WHERE ${Prisma.join(rules, ' AND ')} ORDER BY ${order}, m.id LIMIT 18`;
    return { id: shelf.id, name: shelf.name, keys: matches.map(row => row.id) };
  }));
  const keys = [...new Set(result.flatMap(shelf => shelf.keys))];
  const items = keys.length ? await ctx.db.media.findMany({ where: { ...visible(account), id: { in: keys } }, include: withActivity(account) }) : [];
  const byId = new Map(items.map(item => [item.id, mediaDto(item)]));
  return result.map(({ keys, ...shelf }) => ({ ...shelf, items: keys.flatMap(id => byId.get(id) ?? []) }));
}
