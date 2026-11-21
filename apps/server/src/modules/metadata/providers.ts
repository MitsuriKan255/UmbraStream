import type { Metadata, RemoteArtwork } from './nfo.js';

type TmdbPerson = { name: string; character?: string; job?: string };
type TmdbItem = {
  id: number; title?: string; name?: string; overview?: string; release_date?: string; first_air_date?: string;
  air_date?: string; vote_average?: number; poster_path?: string; backdrop_path?: string; still_path?: string;
  original_title?: string; original_name?: string;
  imdb_id?: string; external_ids?: { tvdb_id?: number; imdb_id?: string };
  genres?: { name: string }[];
  images?: TmdbImages;
  credits?: { cast?: TmdbPerson[]; crew?: TmdbPerson[] };
};
type TmdbImage = { file_path: string; iso_639_1?: string | null; width?: number; height?: number };
type TmdbImages = { logos?: TmdbImage[]; posters?: TmdbImage[]; backdrops?: TmdbImage[] };

const normalized = (value?: string) => (value ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const image = (size: string, path?: string) => path && /^\/[\w.-]+\.(png|jpg|webp)$/i.test(path) ? `https://image.tmdb.org/t/p/${size}${path}` : undefined;
const clean = (result: Metadata) => Object.fromEntries(Object.entries(result).filter(([, value]) => value !== undefined)) as Metadata;

function choices(entries: TmdbImage[] | undefined, size: string, language: string, first?: string, logo = false): RemoteArtwork[] {
  const preferred = language.split('-')[0];
  const weight = (entry: TmdbImage) => entry.file_path === first ? 4 : entry.iso_639_1 === preferred ? 3 : !entry.iso_639_1 ? 2 : entry.iso_639_1 === 'en' ? 1 : 0;
  return [...entries ?? []].sort((a, b) => weight(b) - weight(a)).flatMap<RemoteArtwork>(entry => {
    const path = logo ? entry.file_path?.replace(/\.svg$/i, '.png') : entry.file_path;
    const url = image(size, path);
    return url ? [{ source: 'tmdb', url, language: entry.iso_639_1 ?? undefined, width: entry.width, height: entry.height }] : [];
  }).slice(0, 30);
}

async function tmdbRequest<T>(path: string, token: string, language: string | undefined, query: Record<string, string> = {}): Promise<T | undefined> {
  const search = new URLSearchParams(language ? { language, ...query } : query);
  const response = await fetch('https://api.themoviedb.org/3/' + path + (search.size ? '?' + search : ''), {
    headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(7000)
  });
  if (response.status === 404) return;
  if (!response.ok) throw new Error('TMDB no respondió correctamente (' + response.status + ').');
  return await response.json() as T;
}

export async function tmdbEpisodeGuide(id: string, season: number, language: string, token: string) {
  if (!token || !/^\d{1,12}$/.test(id)) return;
  const show = await tmdbRequest<{ seasons?: { season_number: number }[] }>('tv/' + id, token, language);
  if (!show) return;
  const seasons = (show.seasons ?? []).map(row => row.season_number).filter(value => Number.isInteger(value) && value >= 0 && value <= 999);
  const result = seasons.includes(season) ? await tmdbRequest<{ episodes?: { episode_number: number; name: string; air_date?: string }[] }>(
    'tv/' + id + '/season/' + season, token, language) : undefined;
  return { seasons, episodes: (result?.episodes ?? []).map(row => ({ season, number: row.episode_number, title: row.name, date: row.air_date })) };
}

export async function tmdbLogos(mode: 'movie' | 'tv', id: string, token: string, locale: string) {
  if (!token || !/^\d{1,12}$/.test(id)) return [];
  const images = await tmdbRequest<TmdbImages>(mode + '/' + id + '/images', token, undefined);
  return choices(images?.logos, 'w500', locale, undefined, true);
}

export async function searchTmdb(mode: 'movie' | 'tv', query: string, language: string, token: string) {
  const result = await tmdbRequest<{ results: TmdbItem[] }>('search/' + mode, token, language, { query, include_adult: 'false' });
  return (result?.results ?? []).slice(0, 8).map(row => ({
    id: String(row.id), title: row.name || row.title || '', year: (row.release_date || row.first_air_date)?.slice(0, 4),
    originalTitle: row.original_name || row.original_title, overview: row.overview?.slice(0, 180)
  })).filter(row => Boolean(row.title));
}

export class MetadataProviders {
  private tmdbCache = new Map<string, Promise<Metadata>>();
  private musicCache = new Map<string, Promise<Metadata>>();

  async tmdb(mode: 'movie' | 'tv', local: Metadata, language: string, token: string, episode?: { season: number; episode: number }, allImages = false): Promise<Metadata> {
    if (!token || (!local.title && !local.tmdbId && !local.imdbId && !local.tvdbId)) return {};
    const key = JSON.stringify([mode, local.tmdbId, local.imdbId, local.tvdbId, local.title, local.year, language, episode, allImages]);
    const existing = this.tmdbCache.get(key);
    if (existing) return existing;
    const pending = this.fetchTmdb(mode, local, language, token, episode, allImages);
    this.tmdbCache.set(key, pending);
    pending.catch(() => this.tmdbCache.delete(key));
    return pending;
  }

  private async fetchTmdb(mode: 'movie' | 'tv', local: Metadata, language: string, token: string, episode?: { season: number; episode: number }, allImages = false) {
    let id = local.tmdbId;
    const external = local.imdbId ?? (mode === 'tv' ? local.tvdbId : undefined);
    if (!id && external) {
      const matches = await tmdbRequest<{ movie_results: TmdbItem[]; tv_results: TmdbItem[] }>('find/' + external, token, language,
        { external_source: local.imdbId ? 'imdb_id' : 'tvdb_id' });
      const list = mode === 'movie' ? matches?.movie_results : matches?.tv_results;
      if (list?.length === 1) id = String(list[0].id);
    }
    if (!id && local.title) {
      const hits = await tmdbRequest<{ results: TmdbItem[] }>('search/' + mode, token, language, {
        query: local.title!, ...(local.year ? { [mode === 'movie' ? 'year' : 'first_air_date_year']: String(local.year) } : {})
      });
      const match = hits?.results.filter(hit => [hit.name, hit.title, hit.original_title, hit.original_name]
        .some(title => normalized(title) === normalized(local.title)));
      if (match?.length !== 1) return {};
      id = String(match[0].id);
    }
    if (!id) return {};
    const path = mode + '/' + id + (episode ? `/season/${episode.season}/episode/${episode.episode}` : '');
    const item = await tmdbRequest<TmdbItem>(path, token, language, {
      append_to_response: episode || allImages ? 'credits,external_ids' : 'credits,images,external_ids',
      ...(!episode && !allImages ? { include_image_language: language.split('-')[0] + ',en,null' } : {})
    });
    if (!item) return {};
    const date = item.release_date || item.first_air_date || item.air_date;
    const images = !episode && allImages ? await tmdbRequest<TmdbImages>(path + '/images', token, undefined) : item.images;
    const preferredLogos = choices(images?.logos, 'w500', language, undefined, true);
    const logos = !episode && !allImages && !preferredLogos.length
      ? await tmdbLogos(mode, id, token, language).catch(() => []) : preferredLogos;
    return clean({
      title: item.title || item.name,
      originalTitle: item.original_title || item.original_name,
      year: Number(date?.slice(0, 4)) || undefined,
      date,
      overview: item.overview || undefined,
      genres: item.genres?.map(genre => genre.name),
      rating: item.vote_average || undefined,
      artwork: image('w500', item.poster_path || item.still_path),
      backdrop: image('w1280', item.backdrop_path),
      logo: logos[0]?.url,
      images: episode ? undefined : {
        poster: choices(images?.posters, 'w500', language, item.poster_path), backdrop: choices(images?.backdrops, 'w1280', language, item.backdrop_path), logo: logos
      },
      director: item.credits?.crew?.find(person => person.job === 'Director')?.name,
      cast: item.credits?.cast?.slice(0, 20).map(person => ({ name: person.name, role: person.character ?? '' })),
      provider: 'tmdb', tmdbId: id, tvdbId: item.external_ids?.tvdb_id ? String(item.external_ids.tvdb_id) : undefined,
      imdbId: item.imdb_id || item.external_ids?.imdb_id || undefined
    });
  }

  async music(artist: string, album: string, contact: string) {
    if (!contact || !artist || !album) return {};
    const key = JSON.stringify([artist, album]);
    const existing = this.musicCache.get(key);
    if (existing) return existing;
    const pending = limitedRequest(async () => {
      const escape = (value: string) => value.replace(/[\\"]/g, '\\$&');
      const query = `artist:"${escape(artist)}" AND release:"${escape(album)}"`;
      const response = await fetch('https://musicbrainz.org/ws/2/release/?' + new URLSearchParams({ query, fmt: 'json', limit: '5' }), {
        headers: { 'User-Agent': 'UmbraStream/0.1 (' + contact + ')' }, signal: AbortSignal.timeout(7000)
      });
      if (!response.ok) throw new Error('MusicBrainz no respondió correctamente (' + response.status + ').');
      const result = await response.json() as {
        releases: { id: string; score: number; title: string; date?: string; 'cover-art-archive'?: { front: boolean } }[];
      };
      const match = result.releases.find(item => item.score >= 95 && normalized(item.title) === normalized(album));
      if (!match) return {};
      return clean({
        provider: 'musicbrainz', year: Number(match.date?.slice(0, 4)) || undefined,
        artwork: match['cover-art-archive']?.front && /^[a-f0-9-]{36}$/.test(match.id)
          ? 'https://coverartarchive.org/release/' + match.id + '/front-500' : undefined
      });
    });
    this.musicCache.set(key, pending);
    pending.catch(() => this.musicCache.delete(key));
    return pending;
  }
}

let gate: Promise<unknown> = Promise.resolve();
function limitedRequest<T>(call: () => Promise<T>) {
  const pending = gate.then(call);
  gate = pending.catch(() => null).then(() => new Promise(resolve => setTimeout(resolve, 1100)));
  return pending;
}
