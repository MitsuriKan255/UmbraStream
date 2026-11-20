export type TranscodeCodec = 'h264' | 'hevc' | 'av1';
export type VideoRange = 'SDR' | 'HDR10' | 'HDR10+' | 'HLG' | 'Dolby Vision';
export type Resolution = 480 | 720 | 1080 | 1440 | 2160;
export type VideoPolicy = {
  acceleration: 'auto' | 'videotoolbox' | 'qsv' | 'amf' | 'software'; hardwareDecode: boolean; maxResolution: Resolution;
  maxBitrate: number; softwareThreads: number; throttleSeconds: number; adaptive: boolean; allowHevc: boolean; allowAv1: boolean;
};
export type VideoSupport = { ffmpeg: boolean; videoToolbox: boolean; engines: ('videotoolbox' | 'qsv' | 'amf')[]; canThrottle: boolean;
  encoders: Record<TranscodeCodec, { hardware: string | null; hardwareOptions: string[]; software: string | null }> };
export type VideoEngineLabel = 'VideoToolbox' | 'Intel Quick Sync' | 'AMD AMF' | 'CPU';
export type HlsStatus = { state: 'preparing' | 'ready' | 'failed'; codec: TranscodeCodec | null; encoder: string | null; hardware: boolean; hardwareDecode: boolean; maxResolution: Resolution; remux: boolean; audioCopied: boolean; throttled?: boolean; speed?: number; toneMapped?: boolean; offset: number };
export type Role = 'admin' | 'user' | 'guest';
export type LibraryKind = 'movie' | 'show' | 'music' | 'photo';
import type { LibraryOptions } from '../../apps/server/src/modules/libraries/option-values';
export { defaultLibraryOptions, metadataSources, imageSources, episodeSources, episodeImageSources } from '../../apps/server/src/modules/libraries/option-values';
export type { LibraryOptions } from '../../apps/server/src/modules/libraries/option-values';
export type FolderListing = {
  path: string | null; parent: string | null; selectable: boolean; entries: { name: string; path: string }[]; truncated?: boolean;
};
export interface User { id: string; username: string; name: string; role: Role; active: boolean }
export interface Library {
  id: string; name: string; kind: LibraryKind; language: string; externalMetadata: boolean;
  cover?: string | null; customCover?: boolean; options?: LibraryOptions;
  roots?: { id: string; path: string }[];
  jobs?: ScanJob[]; _count?: { items: number };
}
export interface Activity {
  position: number; duration: number; watched: boolean; favorite: boolean; watchlist: boolean;
  playedAt: string | null; updatedAt: string;
}
export type MediaKind = 'movie' | 'show' | 'episode' | 'album' | 'track' | 'gallery' | 'photo' | 'extra';
export const artworkKinds = ['poster', 'logo', 'backdrop', 'thumb', 'banner'] as const;
export type ArtworkKind = typeof artworkKinds[number];
export type ArtworkSource = 'tmdb' | 'anilist' | 'fanart' | 'tvmaze' | 'folder' | 'upload';
export type ArtworkOption = { id: string; source: ArtworkSource; preview: string; language?: string; width?: number; height?: number; name?: string };
export type ArtworkOptions = { items: ArtworkOption[]; selected: ArtworkSource | null; warnings: string[] };
export type ImdbStatus = { ready: boolean; importing: boolean; error: string | null; updatedAt: string | null };
export interface Media {
  id: string; libraryId: string; parentId: string | null; parentTitle: string | null; kind: MediaKind; title: string; year: number | null;
  overview: string | null; genres: string[]; rating: number | null; createdAt: string;
  season: number | null; episode: number | null; artwork: string | null; backdrop: string | null; logo: string | null;
  thumb: string | null; banner: string | null; artworkProvider: 'fanart' | null;
  artSelections?: Partial<Record<ArtworkKind, ArtworkSource>>;
  cast: { name: string; role: string }[]; director: string | null; artist: string | null; album: string | null;
  track: number | null; date: string | null; originalTitle: string | null; orientation: number | null; edition?: string | null; extraType?: string | null;
  playable: boolean; mime: string | null; duration: number | null; height: number | null;
  video: string | null; range: VideoRange | null; provider: 'tmdb' | 'imdb' | 'tvmaze' | 'anilist' | 'musicbrainz' | null;
  tmdbId: string | null; tvmazeId: number | null; anilistId: string | null; imdbId: string | null;
  activity: Activity | null;
}
export interface Detail extends Media {
  libraryName: string; specialsName?: string; parent: { id: string; title: string } | null;
  lookupLogo?: boolean;
  editions?: Media[]; extras?: Media[];
  children: Media[]; childTotal: number; next: { id: string; title: string } | null;
  seasons: { number: number; count: number }[];
  selectedSeason: number | null;
  continueItem: Media | null;
  versions: MediaVersion[];
}
export type MediaVersion = { id: string; name: string; video: string | null; height: number | null; range: string | null; size: number; path?: string; mime?: string; codecs?: string[]; bitrate?: number | null };
export type SavedShelf = { id: string; name: string; kind: 'all' | 'movie' | 'show' | 'episode' | 'special'; library: string;
  genre: string; unwatched: boolean; uhd: boolean; order: 'recent' | 'title' | 'rating' };
export interface HomeData {
  pinned: { id: string; name: string; items: Media[] }[];
  resume: HomePlaybackItem[]; listening: HomePlaybackItem[]; nextUp: HomePlaybackItem[];
  recentEpisodes: Media[]; recent: Media[]; recommended: Media[]; libraries: Library[];
  recentByLibrary: { libraryId: string; items: HomeRecentItem[] }[];
}
export type HomePlaybackItem = Media & { wideArtwork: string | null };
export type HomeRecentItem = Media & { unplayedEpisodes: number | null };
export interface CatalogPage { items: Media[]; total: number; offset: number }
export type JellyfinReview = { source: string; invalid: number; counts: Record<'matched' | 'ambiguous' | 'missing', number>;
  total: number; offset: number; items: { id: string; title: string; series?: string | null; season?: number | null; episode?: number | null;
    watched: boolean; favorite: boolean; position: number; status: 'matched' | 'ambiguous' | 'missing'; method: string;
    options: { id: string; title: string; library: string; year: number | null; season: number | null; episode: number | null }[] }[] };
export type RelocationPreview = { origin: string; destination: string; targetRoot: string; addRoot: boolean; files: number; titles: number;
  issues: number; problems: { path: string; reason: string }[]; revision: string };
export type EpisodeReview = { id: string; title: string; library: string; season: number; seasons: number[]; indexed: number; covered: number;
  source: 'local' | 'tmdb' | 'tvmaze'; available: { tmdb: boolean; tvmaze: boolean }; warning?: string; expected: number;
  missing: { number: number; title: string; date?: string }[]; missingTotal: number; gaps: { first: number; last: number }[]; gapGroups: number;
  issues: { kind: 'unnumbered' | 'duplicate' | 'combined' | 'file' | 'reference'; title: string; description: string; ids: string[] }[]; issueTotal: number };
export type SeriesTracks = { audio: { language: string; label: string } | null;
  subtitle: { language: string; label: string; kind: 'forced' | 'signs' | 'full' } | null };
export interface Playback {
  duration: number | null; mime: string; codecs: string[]; direct: string; height: number | null; width: number | null; video: string | null; range: VideoRange | null;
  bitrate?: number | null; local?: boolean; outputCodecs: TranscodeCodec[]; maxResolution: Resolution;
  subtitles: { label: string; language: string; src: string; styled?: string; bitmap?: number; forced?: boolean }[];
  audio: { index: number; label: string; language: string; codec: string | null; channels?: number; default: boolean }[];
  fileId: string; progressVersion?: string; generated?: boolean;
  versions: MediaVersion[];
  chapters: { start: number; end: number; title: string; intro: boolean; segment?: 'intro' | 'recap' | 'credits' }[];
  fonts: string[];
  preview: string | null;
}
export interface ScanJob {
  id: string; libraryId: string; library?: { name: string }; mode: 'incremental' | 'full' | 'organize';
  status: 'queued' | 'running' | 'completed' | 'completed_with_errors' | 'failed' | 'cancelled';
  total: number; processed: number; attempt: number; errorCount: number; cancelRequested: boolean;
  createdAt: string; startedAt: string | null; finishedAt: string | null;
  errors?: { id: number; file: string; message: string; time: string }[];
}

export type HomeSection = 'resume' | 'listening' | 'nextUp' | 'recentEpisodes' | 'libraries' | 'recent' | 'recommended';
export const defaultHomeOrder: readonly HomeSection[] = ['libraries', 'resume', 'listening', 'nextUp', 'recent'];
export type PreferredLanguage = 'auto' | 'es' | 'en' | 'ja' | 'fr' | 'it' | 'de' | 'pt' | 'ko' | 'zh';
export interface UserPreferences {
  theme: 'oled' | 'blue' | 'graphite' | 'forest' | 'plum' | 'copper' | 'petrol';
  homeLibraryOrder: string[]; hiddenResume: string[]; dismissedRecommendations: string[];
  skipIntro: 'button' | 'auto' | 'off'; skipRecap: 'button' | 'auto' | 'off'; skipCredits: 'button' | 'auto' | 'off';
  density: 'normal' | 'compact'; motion: 'system' | 'reduced'; backdrops: boolean; pageSize: number;
  featured: boolean; hideWatched: boolean; homeSections: HomeSection[]; savedShelves: SavedShelf[]; nextUpDays: number;
  audioLanguage: PreferredLanguage; preferDefaultAudio: boolean; rememberTracks: 'device' | 'always' | 'never';
  codec: 'auto' | TranscodeCodec; maxResolution: 'auto' | Resolution; autoplay: boolean;
  networkProfile: 'auto' | 'home' | 'remote'; remoteResolution: 'auto' | Resolution; homeBitrate: number; remoteBitrate: number;
  hdrMode: 'auto' | 'preserve' | 'sdr'; audioMode: 'stereo' | 'surround' | 'dialog'; nextInfo: boolean;
  subtitleMode: 'manual' | 'preferred' | 'always'; subtitleLanguage: PreferredLanguage;
  subtitleSize: 'small' | 'normal' | 'large'; subtitleColor: 'white' | 'yellow'; subtitleBackground: boolean;
  rewind: number; forward: number; keyboard: boolean; doubleTap: boolean;
}
export interface PersonalSettings { options: UserPreferences; avatar: string | null }

export interface DashboardData {
  name: string; version: string; uptime: number; counts: Record<string, number>; libraries: number; users: number; sessions: number;
  jobs: ScanJob[];
  activity: { id: number; action: string; actor: string | null; message: string; time: string }[];
  storage: { capacity: number; available: number } | null;
  scheduledMinutes: number;
  playbackSessions?: { id: string; mediaId: string; title: string; account: string; device: string; mode: 'direct' | 'remux' | 'transcode' | 'offline';
    codec?: string; height?: number; engine?: VideoEngineLabel; reason?: string; paused: boolean; position: number }[];
  transcodes: { limit: number; active: { id: string; mediaId: string | null; title: string;
    codec: TranscodeCodec | null; maximum: Resolution; encoder: string | null; hardware: boolean; hardwareDecode: boolean; throttled?: boolean }[] };
  health: { id: string; name: string; scan: (Pick<ScanJob, 'id' | 'status' | 'errorCount'> & { errors?: { file: string; message: string }[] }) | null;
    roots: { path: string; status: 'online' | 'offline' | 'timeout' }[] }[];
}

export type MediaWork = { id: string; kind: 'preview' | 'optimized' | 'offline'; mediaId: string; sourceId: string; resolution: 720 | 1080;
  state: 'queued' | 'running' | 'ready' | 'failed'; title: string; done: number; total: number; size?: number; pinned?: boolean; error?: string };

export type SearchKind = 'movie' | 'show';
export interface SearchResults {
  total: number;
  items: { id: string; title: string; kind: SearchKind; year: number | null; artwork: string }[];
}
