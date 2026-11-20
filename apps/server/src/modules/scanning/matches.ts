import { extname } from 'node:path';
import type { Metadata } from '../metadata/nfo.js';

export type CatalogEntry = {
  identity: string;
  kind: string;
  title: string;
  year?: number | null;
  parentId?: string | null;
  season?: number | null;
  episode?: number | null;
  details: Metadata;
  overrides?: Metadata | null;
};

const normalizeTitle = (title: string) => title.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

function providerIds(item: CatalogEntry) {
  const { tmdbId, imdbId, tvdbId, tvmazeId } = item.details;
  return { tmdb: item.overrides?.linkedTmdbId ?? tmdbId, imdb: imdbId, tvdb: tvdbId, tvmaze: tvmazeId };
}

function edition(item: CatalogEntry) {
  if (item.kind !== 'movie') return '';
  if (item.overrides?.edition || item.details.edition) return normalizeTitle(item.overrides?.edition || item.details.edition || '');
  return normalizeTitle(item.identity).match(/\b(?:directors? cut|director s cut|extended(?: cut| edition)?|theatrical(?: cut| edition)?|unrated|remastered|montaje del director|version extendida)\b/g)
    ?.join('|') ?? '';
}

export function matchKeys(item: CatalogEntry) {
  const title = normalizeTitle(item.details.title || item.title);
  if (item.overrides?.keepSeparate) return [];
  if (item.kind === 'episode') {
    return item.parentId && item.season != null && item.episode != null && title
      ? [JSON.stringify(['episode', item.parentId, item.season, item.episode, title])] : [];
  }
  if (item.kind !== 'movie' && item.kind !== 'show') return [];
  const cut = edition(item);
  const keys = Object.entries(providerIds(item)).flatMap(([provider, value]) => value ? [JSON.stringify([item.kind, cut, provider, value])] : []);
  const year = item.details.year ?? item.year;
  if (title && year != null) keys.push(JSON.stringify([item.kind, cut, 'title', title, year]));
  const extension = extname(item.identity);
  if (item.kind === 'movie' && extension) {
    keys.push(JSON.stringify(['movie', 'filename', item.identity.slice(0, -extension.length), year ?? null]));
  }
  return keys;
}

export function compatible(first: CatalogEntry, second: CatalogEntry) {
  if (first.kind !== second.kind || first.overrides?.keepSeparate || second.overrides?.keepSeparate) return false;
  if (first.kind === 'movie' && edition(first) !== edition(second)) return false;
  const secondIds = providerIds(second);
  // A TMDB value in episode metadata can be the identifier of the series.
  const ids = first.kind === 'episode' ? ['imdb', 'tvdb'] as const : ['tmdb', 'imdb', 'tvdb', 'tvmaze'] as const;
  const firstIds = providerIds(first);
  return ids.every(provider => !firstIds[provider] || !secondIds[provider] || firstIds[provider] === secondIds[provider]);
}

export function sameItem(first: CatalogEntry, second: CatalogEntry) {
  const keys = matchKeys(first);
  return compatible(first, second) && matchKeys(second).some(key => keys.includes(key));
}
