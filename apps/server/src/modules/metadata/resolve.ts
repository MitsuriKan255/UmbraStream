import { anilist } from './anilist.js';
import { mergeArtwork, mergeMetadata } from './artwork.js';
import { fanart } from './fanart.js';
import { imdbMetadata } from './imdb.js';
import type { Metadata } from './nfo.js';
import { MetadataProviders } from './providers.js';
import { Tvmaze } from './tvmaze.js';

export type ProviderSettings = { tmdbToken: string; tvmazeEnabled: boolean; anilistEnabled: boolean; imdbEnabled: boolean; fanartKey: string; fanartPersonalKey?: string;
  metadataPriority: 'local' | 'provider'; artworkPriority: 'local' | 'provider' };
type Lookup = (action: () => Promise<Metadata>) => Promise<Metadata>;

export class MetadataResolver {
  private providers = new MetadataProviders();
  private tvmaze = new Tvmaze();

  constructor(private directory: string, private settings: ProviderSettings, private language: string) {}

  async collection(kind: 'movie' | 'tv', input: Metadata, lookup: Lookup, browseImages = false) {
    const tmdb = await lookup(() => this.providers.tmdb(kind, input, this.language, this.settings.tmdbToken, undefined, browseImages));
    const imdb = this.settings.imdbEnabled && (!tmdb.provider || !tmdb.imdbId || !tmdb.rating || !tmdb.genres?.length || !tmdb.year)
      ? await lookup(async () => imdbMetadata(this.directory, kind, mergeMetadata(tmdb, input))) : {};
    const identity = mergeMetadata(tmdb, imdb, input);
    const needsAnime = identity.anilistId || identity.genres?.some(genre => /anim|anime/i.test(genre)) || !identity.overview;
    const anime = this.settings.anilistEnabled && needsAnime ? await lookup(() => anilist(kind, identity)) : {};
    const beforeMaze = mergeMetadata(identity, anime);
    const maze = kind === 'tv' && this.settings.tvmazeEnabled && (browseImages || !tmdb.provider || !beforeMaze.overview || !beforeMaze.artwork || !beforeMaze.backdrop)
      ? await lookup(() => this.tvmaze.show(beforeMaze)) : {};
    const remote = mergeMetadata(tmdb, imdb, anime, maze);
    const art = await lookup(() => fanart(kind, mergeMetadata(remote, input), this.language, this.settings.fanartKey, this.settings.fanartPersonalKey));
    return { remote, artwork: mergeArtwork(tmdb, anime, art, maze) };
  }

  async episode(series: Metadata, local: Metadata, season: number, episode: number, lookup: Lookup) {
    const tmdb = await lookup(() => this.providers.tmdb('tv', series, this.language, this.settings.tmdbToken, { season, episode }));
    const imdb = this.settings.imdbEnabled && (!tmdb.provider || !tmdb.rating)
      ? await lookup(async () => imdbMetadata(this.directory, 'episode', mergeMetadata(tmdb, local))) : {};
    const maze = series.tvmazeId && (!tmdb.overview || !tmdb.artwork)
      ? await lookup(() => this.tvmaze.episode(series.tvmazeId!, season, episode)) : {};
    return mergeMetadata(tmdb, imdb, maze);
  }
}
