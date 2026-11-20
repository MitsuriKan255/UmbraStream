import { execFile, type ExecFileOptions, type ExecFileOptionsWithBufferEncoding } from 'node:child_process';
import { promisify } from 'node:util';
import { extname } from 'node:path';
import type { Context } from '../../context.js';
import { parseExtras, type PlaybackExtras, type ProbeRecord } from './chapters.js';

const run = promisify(execFile);
export function execute(file: string, args: string[], options: ExecFileOptionsWithBufferEncoding): Promise<{ stdout: Buffer; stderr: Buffer }>;
export function execute(file: string, args: string[], options?: ExecFileOptions): Promise<{ stdout: string; stderr: string }>;
export function execute(file: string, args: string[], options?: ExecFileOptions): Promise<{ stdout: string | Buffer; stderr: string | Buffer }> {
  return run(file, args, { ...options, windowsHide: true });
}
export const formats: Record<string, [string, string]> = {
  mp4: ['video/mp4', 'mov'], m4v: ['video/mp4', 'mov'], mkv: ['video/x-matroska', 'matroska'],
  mov: ['video/quicktime', 'mov'], webm: ['video/webm', 'matroska'], avi: ['video/x-msvideo', 'avi'],
  mpg: ['video/mpeg', 'mpeg'], mpeg: ['video/mpeg', 'mpeg'], ts: ['video/mp2t', 'mpegts'],
  mp3: ['audio/mpeg', 'mp3'], m4a: ['audio/mp4', 'mov'], aac: ['audio/aac', 'aac'],
  flac: ['audio/flac', 'flac'], ogg: ['audio/ogg', 'ogg'], opus: ['audio/ogg', 'ogg'],
  wav: ['audio/wav', 'wav'], aiff: ['audio/aiff', 'aiff'],
  jpg: ['image/jpeg', ''], jpeg: ['image/jpeg', ''], png: ['image/png', ''],
  webp: ['image/webp', ''], gif: ['image/gif', ''], avif: ['image/avif', ''], heic: ['image/heic', '']
};

export function format(path: string) { return formats[extname(path).slice(1).toLowerCase()]; }
export function ffInput(path: string) {
  const demuxer = format(path)?.[1];
  if (!demuxer) throw new Error('Formato multimedia incompatible.');
  return ['-protocol_whitelist', 'file,pipe', '-f', demuxer, '-i', path];
}

export type Stream = {
  index: number; codec_name?: string; codec_type: string; width?: number; height?: number;
  color_transfer?: string; color_primaries?: string; profile?: string; pix_fmt?: string; channels?: number;
  side_data_list?: { side_data_type?: string }[];
  disposition?: { attached_pic?: number; default?: number; forced?: number }; tags?: Record<string, string>;
};
export const probeVersion = 3;
export type DynamicRange = 'SDR' | 'HDR10' | 'HDR10+' | 'HLG' | 'Dolby Vision';
export type Technical = { version?: number; range?: DynamicRange; video?: string; audio?: string; height?: number; width?: number; audioTracks: Stream[]; subtitles: Stream[]; coverIndex?: number; extras?: PlaybackExtras };

export async function probe(ctx: Context, path: string, signal?: AbortSignal) {
  const { stdout } = await execute(ctx.config.FFPROBE_PATH, [
    '-v', 'error', '-show_streams', '-show_format', '-show_chapters', '-of', 'json', ...ffInput(path)
  ], { timeout: 18000, maxBuffer: 1024 * 1024, signal });
  const result = JSON.parse(stdout) as Omit<ProbeRecord, 'streams'> & {
    streams: (Stream & { extradata_size?: number })[]; format: { duration?: string; tags?: Record<string, string> };
  };
  const video = result.streams.find(stream => stream.codec_type === 'video' && !stream.disposition?.attached_pic);
  const audios = result.streams.filter(stream => stream.codec_type === 'audio');
  const audio = audios.find(stream => stream.disposition?.default) ?? audios[0];
  const cover = result.streams.find(stream => stream.disposition?.attached_pic);
  const duration = Number(result.format.duration);
  const sideData = video?.side_data_list?.map(item => item.side_data_type ?? '').join(' ') ?? '';
  const range = !video ? undefined : /DOVI|Dolby Vision/i.test(sideData) ? 'Dolby Vision' : /SMPTE2094-40|HDR10+/i.test(sideData) ? 'HDR10+' :
    video.color_transfer === 'smpte2084' ? 'HDR10' : video.color_transfer === 'arib-std-b67' ? 'HLG' : 'SDR';
  const technical: Technical = {
    version: probeVersion, range,
    video: video?.codec_name, audio: audio?.codec_name, width: video?.width, height: video?.height,
    audioTracks: audios.map(stream => ({ index: stream.index, codec_type: stream.codec_type, codec_name: stream.codec_name, profile: stream.profile, channels: stream.channels, tags: {
      language: stream.tags?.language ?? 'und', title: (stream.tags?.title ?? '').slice(0, 100)
    }, disposition: { default: stream.disposition?.default } })),
    subtitles: result.streams.filter(stream => stream.codec_type === 'subtitle' && ['ass','ssa','subrip','webvtt','mov_text','text','hdmv_pgs_subtitle','dvd_subtitle'].includes(stream.codec_name ?? ''))
      .map(stream => ({ index: stream.index, codec_type: stream.codec_type, codec_name: stream.codec_name, tags: { language: stream.tags?.language ?? 'und', title: (stream.tags?.title ?? '').slice(0, 100) } })),
    coverIndex: cover?.index, extras: parseExtras(result)
  };
  const tags = Object.fromEntries(Object.entries({ ...audio?.tags, ...result.format.tags }).map(([key, value]) => [key.toLowerCase(), value.slice(0, 500)]));
  return {
    duration: Number.isFinite(duration) && duration > 0 ? duration : null,
    technical: JSON.parse(JSON.stringify(technical)) as Technical,
    tags
  };
}
