import type { Prisma } from '@prisma/client';

const summary = {
  id: true, kind: true, title: true, year: true, rating: true, createdAt: true
} satisfies Prisma.MediaSelect;

const normalize = (value: string) => value.normalize('NFKD').replace(/\p{M}+/gu, '')
  .toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

const collator = new Intl.Collator('es', { numeric: true, sensitivity: 'base' });
type Order = 'relevance' | 'recent' | 'title' | 'rating';

export async function searchTitles(db: Pick<Prisma.TransactionClient, 'media'>, where: Prisma.MediaWhereInput, term: string, order: Order = 'relevance') {
  const query = normalize(term);
  if (!query) return [];
  const words = [...new Set(query.split(' '))];
  const candidates = await db.media.findMany({ where, select: summary });
  const matches = candidates.flatMap(item => {
    const title = normalize(item.title);
    const label = item.year ? title + ' ' + item.year : title;
    if (!words.every(word => label.includes(word))) return [];
    const score = title === query ? 0 : label.startsWith(query) ? 1 : label.includes(query) ? 2 : 3;
    return [{ item, score }];
  });
  matches.sort((a, b) => {
    const byTitle = () => collator.compare(a.item.title, b.item.title);
    const primary = order === 'recent' ? b.item.createdAt.getTime() - a.item.createdAt.getTime()
      : order === 'rating' ? (b.item.rating ?? -1) - (a.item.rating ?? -1)
      : order === 'title' ? byTitle() : 0;
    return primary || a.score - b.score || byTitle() || a.item.id.localeCompare(b.item.id);
  });
  return matches.map(({ item }) => item);
}
