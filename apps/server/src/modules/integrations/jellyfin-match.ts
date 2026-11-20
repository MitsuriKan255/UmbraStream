import { basename } from 'node:path';
import type { Metadata } from '../metadata/nfo.js';
import type { JellyfinItem } from './jellyfin-client.js';

export type LocalItem = { id: string; kind: string; title: string; year: number | null; season: number | null; episode: number | null;
  details: unknown; overrides: unknown; parentId: string | null; library: { name: string };
  files: { relativePath: string; root: { path: string } }[] };

const kinds = { Movie: 'movie', Series: 'show', Episode: 'episode' } as const;
export const matchTitle = (value?: string | null) => (value ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const coordinates = (season?: number | null, episode?: number | null) => season != null && episode != null ? season + ':' + episode : '';
const pathKey = (value: string) => value.replace(/\\/g, '/').normalize('NFC');
const supportedIds = (kind: string) => kind === 'episode' ? ['imdb', 'tvdb'] as const : ['imdb', 'tmdb', 'tvdb'] as const;
const labels = (...titles: (string | null | undefined)[]) => [...new Set(titles.map(matchTitle).filter(Boolean))];
function localIds(row: LocalItem) {
  const meta = row.details as Metadata;
  return { tmdb: (row.overrides as Metadata | null)?.linkedTmdbId || meta.tmdbId, imdb: meta.imdbId, tvdb: meta.tvdbId };
}
function foreignIds(row: JellyfinItem) {
  return Object.fromEntries(Object.entries(row.ProviderIds ?? {}).map(([key, value]) => [key.toLowerCase(), value.trim().toLowerCase()]));
}
function add<T>(index: Map<string, T[]>, key: string, row: T) {
  if (!key) return;
  const present = index.get(key);
  if (present) present.push(row);
  else index.set(key, [row]);
}
type Match = { status: 'matched' | 'ambiguous' | 'missing'; method: string; options: LocalItem[] };
const result = (options: LocalItem[], method: string, confident = true): Match => ({
  status: options.length === 1 && confident ? 'matched' : options.length ? 'ambiguous' : 'missing',
  method, options: options.slice(0, 12)
});

export function jellyfinMatcher(locals: LocalItem[], catalog: JellyfinItem[]) {
  const byPath = new Map<string, LocalItem[]>();
  const byTitle = new Map<string, LocalItem[]>();
  const byProvider = new Map<string, LocalItem[]>();
  const byEpisode = new Map<string, LocalItem[]>();
  const series = new Map(catalog.filter(row => row.Type === 'Series').map(row => [row.Id.replace(/-/g, '').toLowerCase(), row]));
  for (const row of locals) {
    for (const file of row.files) add(byPath, row.kind + ':' + pathKey(file.root.path + '/' + file.relativePath), row);
    for (const title of labels(row.title, (row.details as Metadata).title, (row.details as Metadata).originalTitle)) add(byTitle, row.kind + ':' + title, row);
    const identity = localIds(row);
    for (const key of supportedIds(row.kind)) if (identity[key]) add(byProvider, row.kind + ':' + key + ':' + identity[key]?.toLowerCase(), row);
    const position = coordinates(row.season, row.episode);
    if (row.parentId && row.kind === 'episode' && position) add(byEpisode, row.parentId + ':' + position, row);
  }
  const unique = (items: LocalItem[]) => [...new Map(items.map(row => [row.id, row])).values()];
  const byName = (kind: string, ...names: (string | null | undefined)[]) => unique(labels(...names).flatMap(name => byTitle.get(kind + ':' + name) ?? []));

  function match(item: JellyfinItem): Match {
    const kind = kinds[item.Type];
    const ids = foreignIds(item);
    const compatible = (row: LocalItem) => {
      const local = localIds(row);
      return supportedIds(kind).every(key => !ids[key] || !local[key] || local[key]?.toLowerCase() === ids[key]);
    };
    const path = item.Path && pathKey(item.Path);
    const exact = path ? unique(byPath.get(kind + ':' + path) ?? []) : [];
    if (exact.length) return result(exact, 'Ruta exacta', exact.every(compatible));

    const provider = unique(supportedIds(kind).flatMap(key => ids[key] ? byProvider.get(kind + ':' + key + ':' + ids[key]) ?? [] : []));
    if (provider.length) return result(provider, 'Identificador de proveedor', provider.every(compatible));
    if (kind === 'episode') {
      const parent = item.SeriesId && series.get(item.SeriesId.replace(/-/g, '').toLowerCase());
      const parents = parent ? match(parent) : result(byName('show', item.SeriesName), 'Nombre de serie', false);
      const key = coordinates(item.ParentIndexNumber, item.IndexNumber);
      const candidates = key ? unique(parents.options.flatMap(row => byEpisode.get(row.id + ':' + key) ?? [])) : [];
      const name = matchTitle(item.Name);
      const matchingName = candidates.filter(row => labels(row.title, (row.details as Metadata).title, (row.details as Metadata).originalTitle).includes(name));
      if (matchingName.length) return result(matchingName, 'Serie, temporada, episodio y título', matchingName.every(compatible));
      const sameFile = path ? candidates.filter(row => row.files.some(file => pathKey(file.relativePath).split('/').at(-1) === basename(path))) : [];
      if (sameFile.length) return result(sameFile, 'Serie, numeración y nombre del archivo', sameFile.every(compatible));
      return result(candidates.length ? candidates : byName(kind, item.Name).filter(row => parents.options.some(parent => row.parentId === parent.id)),
        'Revisar numeración o título', false);
    }
    const candidates = byName(kind, item.Name, item.OriginalTitle);
    const year = item.ProductionYear;
    const sameYear = year ? candidates.filter(row => row.year === year) : [];
    if (sameYear.length) return result(sameYear, 'Título y año', sameYear.every(compatible) && sameYear.every(row => kind !== 'movie' ||
      !(row.overrides as Metadata | null)?.edition && !(row.details as Metadata).edition));
    return result(candidates.filter(row => !row.year || !year || row.year === year), 'Revisar identificación', false);
  }

  return match;
}
