import { anilist } from './anilist.js';
import { mergeArtwork, mergeMetadata } from './artwork.js';
import { fanart } from './fanart.js';
import { imdbMetadata } from './imdb.js';
import type { Metadata } from './nfo.js';
import { MetadataProviders } from './providers.js';
import { Tvmaze } from './tvmaze.js';
import { episodeImageSources, episodeSources, imageSources, metadataSources, type LibraryOptions } from '../libraries/option-values.js';

export type ProviderSettings = { tmdbToken: string; tvmazeEnabled: boolean; anilistEnabled: boolean; imdbEnabled: boolean; fanartKey: string; fanartPersonalKey?: string;
  metadataPriority: 'local' | 'provider'; artworkPriority: 'local' | 'provider' };
type Lookup = (action: () => Promise<Metadata>) => Promise<Metadata>;

function withoutArtwork(value: Metadata) {
  const { artwork, backdrop, logo, banner, thumb, images, artworkProvider, ...information } = value;
  return information;
}

export class MetadataResolver {
  private providers = new MetadataProviders();
  private tvmaze = new Tvmaze();

  constructor(private directory: string, private settings: ProviderSettings, private language: string, private options?: LibraryOptions) {}

  async collection(kind: 'movie' | 'tv', input: Metadata, lookup: Lookup, browseImages = false) {
    const order = this.options?.metadataSources ?? metadataSources;
    const images = this.options?.imageSources ?? imageSources;
    const uses = (name: typeof metadataSources[number]) => order.includes(name) || images.some(source => source === name);
    const custom = Boolean(this.options?.metadataSources || this.options?.imageSources);
    const tmdb = uses('tmdb') ? await lookup(() => this.providers.tmdb(kind, input, this.language, this.settings.tmdbToken, undefined, browseImages)) : {};
    const imdb = uses('imdb') && this.settings.imdbEnabled && (custom || !tmdb.provider || !tmdb.imdbId || !tmdb.rating || !tmdb.genres?.length || !tmdb.year)
      ? await lookup(async () => imdbMetadata(this.directory, kind, mergeMetadata(tmdb, input))) : {};
    const identity = mergeMetadata(tmdb, imdb, input);
    const needsAnime = custom || identity.anilistId || identity.genres?.some(genre => /anim|anime/i.test(genre)) || !identity.overview;
    const anime = uses('anilist') && this.settings.anilistEnabled && needsAnime ? await lookup(() => anilist(kind, identity)) : {};
    const beforeMaze = mergeMetadata(identity, anime);
    const maze = uses('tvmaze') && kind === 'tv' && this.settings.tvmazeEnabled &&
      (custom || browseImages || !tmdb.provider || !beforeMaze.overview || !beforeMaze.artwork || !beforeMaze.backdrop)
      ? await lookup(() => this.tvmaze.show(beforeMaze)) : {};
    const sources = { tmdb, imdb, anilist: anime, tvmaze: maze };
    const resolved = mergeMetadata(...order.map(source => sources[source]));
    const art = images.includes('fanart') ? await lookup(() => fanart(kind, mergeMetadata(resolved, tmdb, maze, input),
      this.language, this.settings.fanartKey, this.settings.fanartPersonalKey)) : {};
    return { remote: withoutArtwork(resolved), artwork: mergeArtwork({ ...sources, fanart: art }, images) };
  }

  async episode(series: Metadata, local: Metadata, season: number, episode: number, lookup: Lookup) {
    const order = this.options?.episodeSources ?? episodeSources;
    const images = this.options?.episodeImageSources ?? episodeImageSources;
    const uses = (name: typeof episodeSources[number]) => order.includes(name) || images.some(source => source === name);
    const custom = Boolean(this.options?.episodeSources || this.options?.episodeImageSources);
    const tmdb = uses('tmdb') ? await lookup(() => this.providers.tmdb('tv', series, this.language, this.settings.tmdbToken, { season, episode })) : {};
    const imdb = uses('imdb') && this.settings.imdbEnabled && (custom || !tmdb.provider || !tmdb.rating)
      ? await lookup(async () => imdbMetadata(this.directory, 'episode', mergeMetadata(tmdb, local))) : {};
    let maze: Metadata = {};
    if (uses('tvmaze') && this.settings.tvmazeEnabled && (custom || !tmdb.overview || !tmdb.artwork)) {
      const id = series.tvmazeId || (custom && (series.tvdbId || series.imdbId) ? (await lookup(() => this.tvmaze.show(series))).tvmazeId : undefined);
      if (id) maze = await lookup(() => this.tvmaze.episode(id, season, episode));
    }
    const sources = { tmdb, imdb, tvmaze: maze };
    return { ...withoutArtwork(mergeMetadata(...order.map(source => sources[source]))), ...mergeArtwork(sources, images) };
  }
}
