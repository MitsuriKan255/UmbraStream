import type { MediaVersion, Playback, Resolution, SeriesTracks, TranscodeCodec, UserPreferences } from '../../../../../packages/shared';

export const videoNames: Record<string, string> = { h264: 'H.264', hevc: 'HEVC', av1: 'AV1', vp9: 'VP9', vp8: 'VP8', mpeg4: 'MPEG-4' };
export const qualityOptions: Resolution[] = [480, 720, 1080, 1440, 2160];
const languages: Record<string, string> = {
  eng: 'Inglés', en: 'Inglés', jpn: 'Japonés', ja: 'Japonés', spa: 'Español', es: 'Español',
  fra: 'Francés', fre: 'Francés', fr: 'Francés', ita: 'Italiano', it: 'Italiano', deu: 'Alemán',
  ger: 'Alemán', de: 'Alemán', por: 'Portugués', pt: 'Portugués', kor: 'Coreano', ko: 'Coreano',
  zho: 'Chino', chi: 'Chino', zh: 'Chino', und: 'Idioma sin indicar'
};
export function language(value: string) { return languages[value.toLowerCase()] ?? value; }
export function audioTitle(track: Playback['audio'][number], index: number) {
  const name = language(track.language);
  const description = track.label === track.language || track.label === 'Pista ' + track.index ? '' : track.label;
  return [name === 'Idioma sin indicar' ? 'Pista ' + (index + 1) : name, description, track.codec?.toUpperCase(), track.channels && track.channels > 2 ? track.channels === 6 ? '5.1' : track.channels === 8 ? '7.1' : track.channels + ' canales' : null].filter(Boolean).join(' · ');
}

const codecs: Record<TranscodeCodec, string[]> = {
  h264: ['avc1.640033', 'avc1.42E01E'], hevc: ['hvc1.1.6.L153.B0', 'hvc1.1.6.L93.B0'],
  av1: ['av01.0.13M.08', 'av01.0.08M.08']
};

export function browserCodecs(video: HTMLVideoElement) {
  const mediaSource = window.MediaSource ?? (window as Window & { ManagedMediaSource?: typeof MediaSource }).ManagedMediaSource;
  return (Object.keys(codecs) as TranscodeCodec[]).filter(codec => codecs[codec].some(value => {
    const type = 'video/mp4; codecs="' + value + '"';
    return mediaSource ? mediaSource.isTypeSupported(type) : video.canPlayType(type) !== '';
  }));
}

export function sourceLabel(video: string | null, height: number | null, range: string | null) {
  if (!video) return '';
  return [videoNames[video] || video.toUpperCase(), height ? height + 'p' : null, range].filter(Boolean).join(' · ');
}

const nativeNames: Record<string, string> = { h264: 'avc1.42E01E', hevc: 'hvc1.1.6.L93.B0', av1: 'av01.0.08M.08', vp9: 'vp9', vp8: 'vp8',
  aac: 'mp4a.40.2', opus: 'opus', vorbis: 'vorbis', mp3: 'mp3', flac: 'flac' };
export function isDirect(video: HTMLVideoElement, data: { mime: string; codecs: string[] }) {
  const values = data.codecs.map(codec => nativeNames[codec]);
  if (data.mime.startsWith('audio/') && !['audio/mp4', 'audio/ogg'].includes(data.mime)) return video.canPlayType(data.mime) !== '';
  return values.every(Boolean) && video.canPlayType(data.mime + (values.length ? '; codecs="' + values.join(', ') + '"' : '')) !== '';
}

export function playbackLimits(manifest: Playback, prefs?: UserPreferences) {
  const remote = prefs?.networkProfile === 'remote' || prefs?.networkProfile !== 'home' && manifest.local === false;
  const requested = remote ? prefs?.remoteResolution ?? 1080 : prefs?.maxResolution ?? 'auto';
  return { maximum: requested === 'auto' ? requested : Math.min(requested, manifest.maxResolution) as Resolution,
    bitrate: (remote ? prefs?.remoteBitrate : prefs?.homeBitrate) || 0,
    sdr: prefs?.hdrMode === 'sdr' || prefs?.hdrMode !== 'preserve' && !window.matchMedia('(dynamic-range: high)').matches };
}

export function automaticVersion(video: HTMLVideoElement, manifest: Playback, prefs?: UserPreferences) {
  const { maximum, bitrate, sdr } = playbackLimits(manifest, prefs);
  const allowed = (file: MediaVersion) => (maximum === 'auto' || (file.height ?? 0) <= maximum)
    && (!bitrate || !file.bitrate || file.bitrate <= bitrate)
    && (!sdr || !file.range || file.range === 'SDR');
  const score = (file: MediaVersion) => (allowed(file) ? 10000 : 0)
    + (file.mime && file.codecs && isDirect(video, { mime: file.mime, codecs: file.codecs }) ? 5000 : 0)
    + Math.min(file.height ?? 0, 4000);
  return [...manifest.versions].sort((a, b) => score(b) - score(a))[0]?.id;
}

export type PlayOptions = { audio: number; subtitle: number; codec: 'auto' | TranscodeCodec; maximum: Resolution | 'auto'; remember: boolean; rememberSeries: boolean };
type Languages = { audio?: string; subtitle?: string; subtitleLabel?: string; subtitlesOff?: boolean };

function sameLanguage(track: string, selected?: string) {
  const tag = (value: string) => language(value.toLowerCase().split(/[-_]/)[0]);
  return Boolean(selected && selected !== 'auto' && tag(track) === tag(selected));
}

function subtitleKind(track: Playback['subtitles'][number]): NonNullable<SeriesTracks['subtitle']>['kind'] {
  if (/(?:^|[^\p{L}])(?:forced|forzados?)(?:$|[^\p{L}])/iu.test(track.label)) return 'forced';
  if (/signs|songs|carteles|canciones/i.test(track.label)) return 'signs';
  return track.forced ? 'forced' : 'full';
}

function semanticLabel(label: string) {
  return label.toLowerCase().replace(/\d+/g, '').replace(/[^\p{L}]+/gu, ' ').trim();
}
function matchingTrack<T extends { language: string; label: string }>(
  tracks: T[], selected: { language: string; label: string }, filter: (item: T) => boolean = () => true
) {
  const matches = tracks.filter(track => filter(track) && sameLanguage(track.language, selected.language));
  const label = semanticLabel(selected.label);
  return matches.find(track => semanticLabel(track.label) === label) ?? matches[0];
}

export function seriesSelection(item: Playback, options: PlayOptions): SeriesTracks {
  const audio = item.audio.find(track => track.index === options.audio);
  const subtitle = item.subtitles[options.subtitle];
  const fields = (track: { language: string; label: string }) => ({ language: track.language.slice(0, 24) || 'und', label: track.label.slice(0, 120) });
  return { audio: audio ? fields(audio) : null,
    subtitle: subtitle ? { ...fields(subtitle), kind: subtitleKind(subtitle) } : null };
}

export function initialTracks(accountId: string, item: Playback, settings?: UserPreferences, series?: SeriesTracks | null): PlayOptions {
  let preference: Languages = {};
  if (settings?.rememberTracks !== 'never') {
    try { preference = JSON.parse(localStorage.getItem('nova:tracks:' + accountId) || '{}') ?? {}; } catch { /* Use file defaults. */ }
  }
  const defaultAudio = item.audio.find(track => track.default) ?? item.audio[0];
  const selected = item.audio.find(track => sameLanguage(track.language, preference.audio));
  const preferred = item.audio.find(track => sameLanguage(track.language, settings?.audioLanguage));
  const seriesAudio = series?.audio ? matchingTrack(item.audio, series.audio) : undefined;
  const audio = seriesAudio ?? (settings?.preferDefaultAudio ? defaultAudio : selected ?? preferred) ?? defaultAudio;
  let subtitle = -1;
  if (!preference.subtitlesOff) {
    subtitle = item.subtitles.findIndex(track => sameLanguage(track.language, preference.subtitle) && (!preference.subtitleLabel || track.label === preference.subtitleLabel));
    if (subtitle < 0 && settings && settings.subtitleMode !== 'manual') {
      subtitle = item.subtitles.findIndex(track => sameLanguage(track.language, settings.subtitleLanguage));
      if (subtitle < 0 && settings.subtitleMode === 'always' && item.subtitles.length) subtitle = 0;
    }
  }
  if (series) {
    const seriesSubtitle = series.subtitle && matchingTrack(item.subtitles, series.subtitle, track => subtitleKind(track) === series.subtitle?.kind);
    subtitle = series.subtitle === null ? -1 : seriesSubtitle ? item.subtitles.indexOf(seriesSubtitle) : subtitle;
  }
  const { maximum } = playbackLimits(item, settings);
  return { audio: audio?.index ?? -1, subtitle, codec: 'auto', maximum, rememberSeries: Boolean(series),
    remember: settings?.rememberTracks === 'always' || Boolean(preference.audio || preference.subtitle || preference.subtitlesOff) };
}

export function rememberTracks(accountId: string, item: Playback, options: PlayOptions) {
  try {
    const key = 'nova:tracks:' + accountId;
    if (!options.remember) { localStorage.removeItem(key); return; }
    const track = item.subtitles[options.subtitle];
    localStorage.setItem(key, JSON.stringify({ audio: item.audio.find(track => track.index === options.audio)?.language,
      subtitle: track?.language, subtitleLabel: track?.label, subtitlesOff: options.subtitle < 0 }));
  } catch { /* Playback remains available when storage is disabled. */ }
}

export function captionClass(options?: UserPreferences) {
  return 'nova-captions captions-' + (options?.subtitleSize ?? 'normal') + ' captions-' + (options?.subtitleColor ?? 'white') +
    (options?.subtitleBackground === false ? ' captions-clear' : '');
}
