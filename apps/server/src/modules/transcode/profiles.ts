import { z } from 'zod';
import type { Context } from '../../context.js';
import { execute } from '../scanning/probe.js';

export const codecs = z.enum(['h264', 'hevc', 'av1']);
export const engines = z.enum(['auto', 'videotoolbox', 'qsv', 'amf', 'software']);
export const resolutions = [480, 720, 1080, 1440, 2160] as const;
export const resolution = z.union([z.literal(480), z.literal(720), z.literal(1080), z.literal(1440), z.literal(2160)]);
export type Codec = z.infer<typeof codecs>;
export type Engine = z.infer<typeof engines>;
export type Resolution = z.infer<typeof resolution>;
export type VideoSettings = {
  acceleration: Engine; hardwareDecode: boolean; maxResolution: Resolution;
  maxBitrate: number; softwareThreads: number; throttleSeconds?: number; adaptive: boolean; allowHevc: boolean; allowAv1: boolean;
};

const candidates: Record<Codec, string[]> = { h264: ['libx264'], hevc: ['libx265'], av1: ['libsvtav1', 'libaom-av1'] };
type HardwareEngine = 'videotoolbox' | 'qsv' | 'amf';
type Encoder = { software: string | null; hardware: string | null; hardwareOptions: string[] };
export type Capabilities = { ffmpeg: boolean; encoders: Record<Codec, Encoder>; videoToolbox: boolean; engines: HardwareEngine[]; canThrottle: boolean };
const filterCache = new Map<string, Promise<Set<string>>>();
export function videoFilters(ctx: Context) {
  const path = ctx.config.FFMPEG_PATH;
  let current = filterCache.get(path);
  if (!current) {
    current = execute(path, ['-hide_banner', '-filters'], { timeout: 4000, maxBuffer: 1024 * 1024 })
      .then(({ stdout }) => new Set(stdout.split('\n').flatMap(line => /^\s*[TSC.]{2,3}\s+(\w+)\s+/.exec(line)?.[1] ?? [])))
      .catch(() => { filterCache.delete(path); return new Set<string>(); });
    filterCache.set(path, current);
  }
  return current;
}
const cache = new Map<string, { until: number; promise: Promise<Capabilities> }>();

export function allowsSoftware(codec: Codec, policy: VideoSettings) {
  return policy.acceleration === 'auto' || policy.acceleration === 'software' || policy.acceleration === 'videotoolbox' && codec === 'av1';
}

export function hardwareEncoders(encoder: Encoder, acceleration: Engine) {
  if (acceleration === 'auto') return encoder.hardwareOptions;
  return encoder.hardwareOptions.filter(name => name.endsWith('_' + acceleration));
}

export function hasOutput(codec: Codec, policy: VideoSettings, support: Capabilities) {
  const encoder = support.encoders[codec];
  return (codec !== 'hevc' || policy.allowHevc) && (codec !== 'av1' || policy.allowAv1) && Boolean(
    hardwareEncoders(encoder, policy.acceleration).length || allowsSoftware(codec, policy) && encoder.software
  );
}

export function capabilities(ctx: Context): Promise<Capabilities> {
  const path = ctx.config.FFMPEG_PATH;
  const found = cache.get(path);
  if (found && found.until > Date.now()) return found.promise;
  const promise = (async () => {
    const report = await execute(path, ['-hide_banner', '-encoders'], { timeout: 4000, maxBuffer: 1024 * 1024 }).catch(() => null);
    const available = new Set((report?.stdout ?? '').split('\n').map(line => /^\s*V[A-Z.]{5}\s+(\S+)/.exec(line)?.[1]).filter(Boolean));
    const engines: HardwareEngine[] = process.platform === 'darwin' ? ['videotoolbox'] : process.platform === 'win32' ? ['qsv', 'amf'] : [];
    const encoders = Object.fromEntries(codecs.options.map(codec => {
      const hardwareOptions = engines.map(engine => codec + '_' + engine).filter(name => available.has(name));
      return [codec, { software: candidates[codec].find(name => available.has(name)) ?? null,
        hardware: hardwareOptions[0] ?? null, hardwareOptions }];
    })) as Record<Codec, Encoder>;
    return { ffmpeg: Boolean(report), encoders, videoToolbox: engines.includes('videotoolbox') && Object.values(encoders).some(encoder => Boolean(encoder.hardware)),
      engines, canThrottle: process.platform !== 'win32' };
  })();
  cache.set(path, { until: Date.now() + 60000, promise });
  return promise;
}

export async function testHardware(ctx: Context, codec: Codec, acceleration: Engine = 'auto') {
  const candidates = hardwareEncoders((await capabilities(ctx)).encoders[codec], acceleration === 'software' ? 'auto' : acceleration);
  for (const encoder of candidates) {
    const result = await execute(ctx.config.FFMPEG_PATH, [
      '-nostdin', '-hide_banner', '-v', 'error', '-f', 'lavfi', '-i', 'color=s=3840x2160:r=24',
      '-frames:v', '2', '-vf', 'format=nv12', '-c:v', encoder, ...hardwareOptions(encoder), '-b:v', '16M', '-f', 'null', '-'
    ], { timeout: 10000, maxBuffer: 1024 * 128 }).catch(() => null);
    if (result) return { available: true, encoder, resolution: 2160 };
  }
  return { available: false, encoder: candidates[0] ?? null, resolution: 2160 };
}

export function hardwareOptions(encoder: string) {
  if (encoder.endsWith('_videotoolbox')) return ['-allow_sw', '0', '-prio_speed', '1'];
  if (encoder.endsWith('_qsv')) return ['-preset', 'veryfast', '-async_depth', '4'];
  if (encoder.endsWith('_amf')) return ['-usage', 'transcoding', '-preset', 'speed'];
  return [];
}

export function videoWidth(level: Resolution) {
  return Math.min(3840, Math.round(level * 16 / 9 / 2) * 2);
}

const bitrates: Record<Resolution, number> = { 480: 1.2, 720: 2.6, 1080: 5.5, 1440: 10, 2160: 22 };
export function videoProfiles(width: number | undefined, height: number | undefined, maximum: Resolution, limit: number, adaptive: boolean, codec: Codec) {
  const sourceWidth = width || 854;
  const sourceHeight = height || 480;
  const top = { width: Math.min(sourceWidth, videoWidth(maximum)), height: Math.min(sourceHeight, maximum) };
  const levels = adaptive ? [480, 720, 1080].filter(level =>
    level < maximum && sourceHeight >= level * 1.24 && sourceWidth >= videoWidth(level as Resolution) * 1.12
  ).slice(-2) as Resolution[] : [];
  const topLevel = resolutions.find(level => top.height <= level && top.width <= videoWidth(level)) ?? maximum;
  return [...levels.map(level => ({ width: videoWidth(level), height: level, level })), { ...top, level: topLevel }]
    .map(({ width, height, level }) => ({
      width: Math.max(2, width - width % 2), height: Math.max(2, height - height % 2),
      bitrate: Math.round(Math.min(limit, bitrates[level] * (codec === 'h264' ? 1 : 0.68)) * 1000)
    }));
}
