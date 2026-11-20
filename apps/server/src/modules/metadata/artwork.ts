import { join } from 'node:path';
import { imageSources } from '../libraries/option-values.js';
import type { ArtworkKind, LocalImage, Metadata, RemoteArtwork } from './nfo.js';

export const artworkKinds = ['poster', 'logo', 'backdrop', 'thumb', 'banner'] as const;
const fields = { poster: 'artwork', backdrop: 'backdrop', logo: 'logo', thumb: 'thumb', banner: 'banner' } as const;
const localFields = { poster: 'artFile', backdrop: 'backdropFile', logo: 'logoFile', thumb: 'thumbFile', banner: 'bannerFile' } as const;
const fileNames = { poster: ['poster.jpg', 'poster.png', 'poster.webp', 'folder.jpg'], logo: ['clearlogo.png', 'logo.png', 'clearlogo.webp', 'logo.webp'],
  backdrop: ['fanart.jpg', 'fanart.png', 'fanart.webp', 'backdrop.jpg', 'backdrop.png', 'background.jpg'],
  thumb: ['thumb.jpg', 'thumb.png', 'thumb.webp', 'landscape.jpg', 'landscape.png'], banner: ['banner.jpg', 'banner.png', 'banner.webp'] };
const suffixes = { poster: 'poster', logo: 'clearlogo', backdrop: 'fanart', thumb: 'thumb', banner: 'banner' };

export function possibleArtworkFiles(kind: ArtworkKind, folder: string, prefix?: string) {
  return [...new Set([...(prefix ? ['png', 'jpg', 'webp'].map(ext => prefix + '-' + suffixes[kind] + '.' + ext) : []),
    ...fileNames[kind].map(name => join(folder, name))])];
}

export function savedArtworkPath(directory: string, name: string) {
  if (!/^[a-f0-9-]{36}\.webp$/.test(name)) throw new Error('Imagen guardada no válida.');
  return join(directory, 'custom-artwork', name);
}

export function mergeMetadata(...ordered: Metadata[]) {
  const merged = {} as Record<string, unknown>;
  for (const source of ordered) for (const [key, value] of Object.entries(source)) {
    if (merged[key] === undefined && value !== undefined && value !== '' && (!Array.isArray(value) || value.length)) merged[key] = value;
  }
  return merged as Metadata;
}

export function mergeArtwork(sources: Partial<Record<typeof imageSources[number], Metadata>>,
  order: readonly typeof imageSources[number][] = imageSources): Metadata {
  const result: Metadata = { images: {} };
  for (const kind of artworkKinds) {
    const field = fields[kind];
    const choices = order.flatMap((source): RemoteArtwork[] => {
      const data = sources[source];
      if (!data) return [];
      const entries = data.images?.[kind] ?? [];
      const first = data[field];
      if (first && !entries.some(image => image.url === first)) return [{ source, url: first }, ...entries];
      return entries;
    });
    const seen = new Set<string>();
    const unique = choices.filter(option => {
      if (seen.has(option.url)) return false;
      seen.add(option.url);
      return true;
    });
    if (!unique.length) continue;
    result[field] = unique[0].url;
    result.images![kind] = unique;
    if (unique[0].source === 'fanart') result.artworkProvider = 'fanart';
  }
  return result;
}

export function hasArtworkIdentity(item: Metadata) {
  return Boolean(/^\d{1,12}$/.test(item.tmdbId ?? '') || /^\d{1,14}$/.test(item.tvdbId ?? '') || /^tt\d{4,14}$/.test(item.imdbId ?? ''));
}

export function imageFilesFor(details: Metadata, kind: ArtworkKind): LocalImage[] {
  const first = details[localFields[kind]];
  const choices = details.localImages?.[kind];
  return choices?.length ? choices : first ? [first] : [];
}

export function imageUrlsFor(details: Metadata, kind: ArtworkKind) {
  const choices = details.images?.[kind] ?? [];
  return [...new Set(choices.map(choice => choice.source))].map(source => choices.find(choice => choice.source === source)!.url);
}
