export const metadataSources = ['tmdb', 'imdb', 'anilist', 'tvmaze'] as const;
export const imageSources = ['tmdb', 'anilist', 'fanart', 'tvmaze'] as const;
export const episodeSources = ['tmdb', 'imdb', 'tvmaze'] as const;
export const episodeImageSources = ['tmdb', 'tvmaze'] as const;
type Priority = 'inherit' | 'local' | 'provider';
export interface LibraryOptions {
  metadataSources?: typeof metadataSources[number][] | null;
  imageSources?: typeof imageSources[number][] | null;
  episodeSources?: typeof episodeSources[number][] | null;
  episodeImageSources?: typeof episodeImageSources[number][] | null;
  metadataPriority: Priority;
  artworkPriority: Priority;
  readNfo: boolean;
  interval: number;
  watch: boolean;
  merge: boolean;
  embeddedTitles: boolean;
  embeddedEpisodes: boolean;
  specialsName: string;
  musicbrainz: boolean;
  multiArtists: boolean;
  embeddedCover: boolean;
  frameFallback: boolean;
  genreSeparators: string;
}
export const defaultLibraryOptions: LibraryOptions = {
  metadataPriority: 'inherit', artworkPriority: 'inherit', readNfo: true, interval: -1, watch: false, merge: true,
  embeddedTitles: false, embeddedEpisodes: false, specialsName: 'Especiales', musicbrainz: true, multiArtists: false, embeddedCover: true, frameFallback: true, genreSeparators: ''
};
