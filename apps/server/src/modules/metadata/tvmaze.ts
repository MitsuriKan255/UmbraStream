import type { Metadata } from './nfo.js';

type MazeItem = {
  id: number; url?: string; name: string; premiered?: string; airdate?: string; summary?: string; genres?: string[];
  rating?: { average?: number }; image?: { medium?: string; original?: string };
  externals?: { thetvdb?: number | null; imdb?: string | null };
};
type MazeArtwork = { type: string; resolutions?: { original?: { url: string }; medium?: { url: string } } };
type MazeEpisode = MazeItem & { season: number; number: number | null };

const titleKey = (title: string) => title.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

async function fetchMaze<T>(path: string): Promise<T | undefined> {
  let url = new URL(path, 'https://api.tvmaze.com');
  for (let i = 0; i < 2; i++) {
    if (url.origin !== 'https://api.tvmaze.com') break;
    const response = await fetch(url, { signal: AbortSignal.timeout(6500), redirect: 'manual', headers: { 'User-Agent': 'UmbraStream/0.1' } });
    const destination = response.headers.get('location');
    if (response.status === 301 && destination) { url = new URL(destination, url); continue; }
    if (response.status === 404) return;
    if (!response.ok) throw new Error('TVmaze no respondió correctamente (' + response.status + ').');
    return response.json() as Promise<T>;
  }
  throw new Error('TVmaze devolvió una redirección no válida.');
}

function plain(text?: string) {
  return text?.replace(/<[^>]*>/g, ' ').replace(/&(?:amp|quot|apos|lt|gt|nbsp|#39);/g, value =>
    ({ '&amp;': '&', '&quot;': '"', '&apos;': "'", '&#39;': "'", '&lt;': '<', '&gt;': '>', '&nbsp;': ' ' })[value] ?? value)
    .replace(/\s+/g, ' ').trim().slice(0, 12000);
}

function trustedImage(value?: string) {
  return value && /^https:\/\/static\.tvmaze\.com\/uploads\/images\/[\w/.-]+\.(jpg|jpeg|png|webp)$/i.test(value) ? value : undefined;
}

function fields(item: MazeItem): Metadata {
  const date = item.premiered || item.airdate;
  return Object.fromEntries(Object.entries({ title: item.name, date, year: Number(date?.slice(0, 4)) || undefined,
    overview: plain(item.summary), genres: item.genres, rating: item.rating?.average ?? undefined,
    artwork: trustedImage(item.image?.medium || item.image?.original), provider: 'tvmaze'
  }).filter(([, value]) => value !== undefined)) as Metadata;
}

export async function tvmazeEpisodeGuide(local: Metadata) {
  let id = local.tvmazeId;
  if (!id && local.tvdbId && /^\d{1,12}$/.test(local.tvdbId)) {
    id = (await fetchMaze<MazeItem>('/lookup/shows?thetvdb=' + local.tvdbId))?.id;
  }
  if (!id && local.imdbId && /^tt\d{1,12}$/.test(local.imdbId)) {
    id = (await fetchMaze<MazeItem>('/lookup/shows?imdb=' + local.imdbId))?.id;
  }
  if (!id || !Number.isSafeInteger(id) || id < 1) return;
  const rows = await fetchMaze<MazeEpisode[]>('/shows/' + id + '/episodes?specials=1');
  if (!rows) return;
  const episodes = rows.flatMap(row => row.number == null ? [] : [{ season: row.season, number: row.number, title: row.name, date: row.airdate }]);
  return { seasons: [...new Set(episodes.map(row => row.season))], episodes };
}

export class Tvmaze {
  private cache = new Map<string, Promise<Metadata>>();
  private episodes = new Map<number, Promise<MazeEpisode[] | undefined>>();
  show(local: Metadata) {
    const key = JSON.stringify([local.tvdbId, local.imdbId, local.title, local.year]);
    const existing = this.cache.get(key);
    if (existing) return existing;
    const result = this.resolve(local);
    this.cache.set(key, result);
    return result;
  }
  private async resolve(local: Metadata) {
    let match: MazeItem | undefined;
    if (local.tvdbId) match = await fetchMaze<MazeItem>('/lookup/shows?thetvdb=' + local.tvdbId);
    if (!match && local.imdbId) match = await fetchMaze<MazeItem>('/lookup/shows?imdb=' + local.imdbId);
    if (!match && local.title) {
      const results = await fetchMaze<{ show: MazeItem }[]>('/search/shows?' + new URLSearchParams({ q: local.title }));
      const matches = results?.map(row => row.show).filter(show => titleKey(show.name) === titleKey(local.title!) &&
        (!local.year || String(local.year) === show.premiered?.slice(0, 4)));
      if (matches?.length === 1) [match] = matches;
    }
    if (!match) return {};
    const images = await fetchMaze<MazeArtwork[]>('/shows/' + match.id + '/images').catch(() => undefined);
    const background = images?.find(image => image.type === 'background');
    const backdrop = trustedImage(background?.resolutions?.original?.url);
    return { ...fields(match), ...(backdrop ? { backdrop } : {}), tvmazeId: match.id,
      ...(match.externals?.thetvdb ? { tvdbId: String(match.externals.thetvdb) } : {}),
      ...(match.externals?.imdb ? { imdbId: match.externals.imdb } : {}) };
  }
  async episode(id: number, season: number, episode: number) {
    let list = this.episodes.get(id);
    if (!list) {
      list = fetchMaze<MazeEpisode[]>('/shows/' + id + '/episodes?specials=1');
      this.episodes.set(id, list);
    }
    const item = (await list)?.find(row => row.season === season && row.number === episode);
    return item ? { ...fields(item), tvmazeId: id } : {};
  }
}
