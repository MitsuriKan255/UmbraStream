import { SaxesParser } from 'saxes';
import { HttpError } from '../../context.js';
import { localText } from '../libraries/files.js';
export type ArtworkKind = 'poster' | 'logo' | 'backdrop' | 'thumb' | 'banner';
export type ArtworkSource = 'tmdb' | 'anilist' | 'fanart' | 'tvmaze' | 'folder' | 'upload';
export type LocalImage = { rootId: string; path: string };
export type RemoteArtwork = { source: 'tmdb' | 'anilist' | 'fanart' | 'tvmaze'; url: string; language?: string; width?: number; height?: number };
export type ImageChoice = RemoteArtwork | { source: 'folder'; file: LocalImage };
export type ImageSelection = { source: ArtworkSource; name: string };

type Node = { name: string; text: string; children: Node[]; type?: string };
export type Metadata = {
  title?: string;
  year?: number;
  overview?: string;
  genres?: string[];
  rating?: number;
  artwork?: string;
  backdrop?: string;
  cast?: { name: string; role: string }[];
  director?: string;
  logo?: string;
  thumb?: string;
  banner?: string;
  artworkProvider?: 'fanart';
  remoteImagesFirst?: boolean;
  images?: Partial<Record<ArtworkKind, RemoteArtwork[]>>;
  localImages?: Partial<Record<ArtworkKind, LocalImage[]>>;
  imageSelections?: Partial<Record<ArtworkKind, ImageSelection>>;
  imageRevision?: string;
  originalTitle?: string;
  date?: string;
  artist?: string;
  album?: string;
  track?: number;
  orientation?: number;
  tmdbId?: string; imdbId?: string; tvdbId?: string; tvmazeId?: number; anilistId?: string; linkedTmdbId?: string;
  keepSeparate?: boolean;
  edition?: string; extraType?: string; extraFolder?: string;
  provider?: 'tmdb' | 'imdb' | 'tvmaze' | 'anilist' | 'musicbrainz';
  showTitle?: string;
  season?: number;
  episode?: number;
  episodeEnd?: number;
  thumbnailFrame?: boolean;
  artFile?: { rootId: string; path: string };
  backdropFile?: { rootId: string; path: string };
  logoFile?: { rootId: string; path: string };
  thumbFile?: { rootId: string; path: string };
  bannerFile?: { rootId: string; path: string };
};

function child(node: Node, name: string) { return node.children.find(part => part.name === name); }
function value(node: Node, name: string) { return child(node, name)?.text.trim().slice(0, 12000) || undefined; }
function number(value: string | undefined, max: number) {
  if (!value || !/^\d+(\.\d+)?$/.test(value)) return undefined;
  const parsed = Number(value);
  return parsed <= max ? parsed : undefined;
}

export function parseNfo(xml: string): Metadata {
  const document: Node = { name: '', text: '', children: [] };
  const stack = [document];
  const parser = new SaxesParser();
  parser.on('doctype', () => { throw new Error('Los archivos NFO con DOCTYPE no se admiten.'); });
  parser.on('opentag', tag => {
    if (stack.length > 40) throw new Error('El NFO supera el límite de profundidad.');
    const node = { name: tag.name.toLowerCase(), text: '', children: [], type: tag.attributes.type };
    stack.at(-1)!.children.push(node);
    stack.push(node);
  });
  const append = (text: string) => { stack.at(-1)!.text += text; };
  parser.on('text', append);
  parser.on('cdata', append);
  parser.on('closetag', () => stack.pop());
  parser.write(xml.replace(/^\uFEFF/, '')).close();
  const root = document.children[0];
  if (!root || !['tvshow', 'episodedetails', 'movie', 'season', 'album', 'artist', 'musicvideo'].includes(root.name)) return {};
  const cast = root.children.filter(node => node.name === 'actor' && (!value(node, 'type') || value(node, 'type') === 'Actor'))
    .map(node => ({ name: value(node, 'name') ?? '', role: value(node, 'role') ?? '' }))
    .filter(person => person.name).slice(0, 30);
  const genres = root.children.filter(node => node.name === 'genre').map(node => node.text.trim()).filter(Boolean).slice(0, 30);
  const year = number(value(root, 'year'), 3000);
  const unique = (type: string) => root.children.find(node => node.name === 'uniqueid' && node.type?.toLowerCase() === type)?.text.trim();
  const tmdbId = value(root, 'tmdbid') || unique('tmdb');
  const tvdbId = value(root, 'tvdbid') || unique('tvdb');
  const imdbId = value(root, 'imdbid') || value(root, 'imdb_id') || unique('imdb') || value(root, 'id');
  const anilistId = value(root, 'anilistid') || unique('anilist');
  return Object.fromEntries(Object.entries({
    title: value(root, 'title')?.slice(0, 240),
    originalTitle: value(root, 'originaltitle')?.slice(0, 240),
    edition: value(root, 'edition')?.slice(0, 100),
    overview: value(root, 'plot') ?? value(root, 'outline'),
    year: year && year >= 1800 ? Math.trunc(year) : undefined,
    rating: number(value(root, 'rating'), 10),
    genres: genres.length ? genres : undefined,
    cast: cast.length ? cast : undefined,
    director: value(root, 'director'),
    imdbId: imdbId && /^tt\d{4,14}$/.test(imdbId) ? imdbId : undefined,
    tvdbId: tvdbId && /^\d{1,12}$/.test(tvdbId) ? tvdbId : undefined,
    tmdbId: tmdbId && /^\d{1,12}$/.test(tmdbId) ? tmdbId : undefined,
    anilistId: anilistId && /^\d{1,9}$/.test(anilistId) ? anilistId : undefined,
    date: value(root, 'aired') ?? value(root, 'premiered') ?? value(root, 'releasedate'),
    showTitle: value(root, 'showtitle')?.slice(0, 240),
    season: number(value(root, 'season'), 999),
    episode: number(value(root, 'episode'), 9999),
    episodeEnd: number(value(root, 'episodenumberend') ?? value(root, 'episodeend'), 9999)
  }).filter(([, part]) => part !== undefined));
}

export async function readNfo(root: string, path: string) {
  try {
    return parseNfo(await localText(root, path, 512 * 1024));
  } catch (error) {
    if (error instanceof HttpError && error.statusCode === 404) return {};
    throw new Error('NFO inválido o demasiado grande.');
  }
}
