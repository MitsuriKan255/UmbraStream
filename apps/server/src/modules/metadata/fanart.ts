import type { Metadata, RemoteArtwork } from './nfo.js';

type Image = { url?: string; lang?: string; likes?: string | number; width?: number; height?: number; season?: string };
const tvFields = {
  artwork: ['tvposter'], backdrop: ['showbackground'], logo: ['hdtvlogo', 'clearlogo'], thumb: ['tvthumb'], banner: ['tvbanner']
} as const;
const movieFields = {
  artwork: ['movieposter'], backdrop: ['moviebackground'], logo: ['hdmovielogo', 'movielogo'], thumb: ['moviethumb'], banner: ['moviebanner']
} as const;

export function pickFanart(response: Record<string, Image[] | unknown>, kind: 'movie' | 'tv', locale: string): Metadata {
  const language = locale.split('-')[0];
  const preference = (entry: Image) => entry.lang === language ? 3 : !entry.lang || entry.lang === '00' ? 2 : entry.lang === 'en' ? 1 : 0;
  const fields: Record<keyof typeof tvFields, readonly string[]> = kind === 'tv' ? tvFields : movieFields;
  const result: Metadata = { images: {} };
  for (const [field, keys] of Object.entries(fields)) {
    const candidates = keys.flatMap(key => Array.isArray(response[key]) ? response[key] as Image[] : [])
      .filter(entry => /^https?:\/\/assets\.fanart\.tv\/fanart\//.test(entry.url ?? '') && (field === 'logo' || !entry.season || entry.season === 'all'));
    const sorted = candidates.sort((a, b) => preference(b) - preference(a) || (Number(b.likes) || 0) - (Number(a.likes) || 0)).slice(0, 20);
    const entries: RemoteArtwork[] = sorted.map(entry => ({ source: 'fanart', url: entry.url!.replace(/^http:/, 'https:'),
      language: entry.lang === '00' ? undefined : entry.lang, width: entry.width ? Number(entry.width) : undefined, height: entry.height ? Number(entry.height) : undefined }));
    if (entries.length) {
      const key = field as keyof typeof fields;
      result[key] = entries[0].url;
      result.images![key === 'artwork' ? 'poster' : key] = entries;
    }
  }
  return Object.keys(result.images!).length ? { ...result, artworkProvider: 'fanart' } : {};
}

export async function fanart(kind: 'movie' | 'tv', item: Metadata, locale: string, key: string, personal = ''): Promise<Metadata> {
  if (!key && !personal) return {};
  const type = kind === 'tv' ? 'tv' : 'movies';
  const identities = [
    ...(kind === 'tv' ? [['tvdb', item.tvdbId]] as const : []),
    ['tmdb', item.tmdbId], ['imdb', item.imdbId]
  ] as const;
  const signal = AbortSignal.timeout(6500);
  for (const [source, value] of identities) {
    if (!value || !(source === 'imdb' ? /^tt\d{4,14}$/ : /^\d{1,14}$/).test(value)) continue;
    const url = new URL('https://webservice.fanart.tv/v3.2/' + type + '/' + value);
    url.searchParams.set('source', source);
    const response = await fetch(url, { headers: { Accept: 'application/json', ...(key ? { 'api-key': key } : {}),
      ...(personal ? { 'client-key': personal } : {}) }, redirect: 'error', signal });
    if (response.status === 404) { await response.body?.cancel(); continue; }
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 401 || response.status === 403) throw new Error('Fanart.tv rechazó la clave. Compruébala en Administración → Metadatos.');
      throw new Error('Fanart.tv respondió con un error (' + response.status + ').');
    }
    const data = await response.json() as Record<string, Image[] | unknown>;
    const wrapped = data.images;
    return pickFanart(wrapped && typeof wrapped === 'object' && !Array.isArray(wrapped) ? wrapped as Record<string, Image[]> : data, kind, locale);
  }
  return {};
}
