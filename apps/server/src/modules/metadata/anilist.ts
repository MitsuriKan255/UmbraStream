import type { Metadata } from './nfo.js';

type Anime = {
  id: number; title?: { english?: string; romaji?: string; native?: string }; format?: string; countryOfOrigin?: string;
  startDate?: { year?: number }; description?: string; genres?: string[]; averageScore?: number;
  coverImage?: { large?: string }; bannerImage?: string;
};
const query = `query($id:Int,$search:String){Page(perPage:8){media(id:$id,search:$search,type:ANIME,isAdult:false){
  id title{english romaji native} format countryOfOrigin startDate{year} description(asHtml:false) genres averageScore coverImage{large} bannerImage
}}}`;
const normalize = (value: string) => value.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

let nextRequest = 0;
export async function anilist(kind: 'movie' | 'tv', item: Metadata): Promise<Metadata> {
  if (!item.title) return {};
  const start = Math.max(Date.now(), nextRequest);
  nextRequest = start + 2250;
  if (start > Date.now()) await new Promise(resolve => setTimeout(resolve, start - Date.now()));
  const id = item.anilistId ? Number(item.anilistId) : undefined;
  const search = item.originalTitle || item.title;
  const response = await fetch('https://graphql.anilist.co', { method: 'POST', redirect: 'error',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ query, variables: id ? { id } : { search } }), signal: AbortSignal.timeout(5500) });
  if (response.status === 404) return {};
  if (!response.ok) throw new Error('AniList respondió con un error (' + response.status + ').');
  const parsed = await response.json() as { data?: { Page?: { media?: Anime[] } } };
  const known = [item.title, item.originalTitle].filter((name): name is string => !!name).map(normalize);
  const results = (parsed.data?.Page?.media ?? []).filter(row => (kind === 'movie' ? row.format === 'MOVIE' : row.format !== 'MOVIE') &&
    (id ? id === row.id : row.countryOfOrigin === 'JP' && (!item.year || row.startDate?.year === item.year) &&
      Object.values(row.title ?? {}).some(name => name && known.includes(normalize(name)))));
  if (results.length !== 1) return {};
  const row = results[0];
  const overview = row.description?.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').trim().slice(0, 12000);
  return Object.fromEntries(Object.entries({
    provider: 'anilist', anilistId: String(row.id), title: row.title?.english || row.title?.romaji,
    originalTitle: row.title?.native ?? row.title?.romaji, year: row.startDate?.year, overview,
    genres: row.genres?.length ? row.genres : undefined, rating: row.averageScore ? row.averageScore / 10 : undefined,
    artwork: row.coverImage?.large, backdrop: row.bannerImage, banner: row.bannerImage
  }).filter(([, value]) => value !== undefined)) as Metadata;
}
