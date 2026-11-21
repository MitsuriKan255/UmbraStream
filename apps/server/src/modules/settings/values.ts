import { engines, resolution, type VideoSettings } from '../transcode/profiles.js';
import type { Context } from '../../context.js';

export async function settings(ctx: Context) {
  const rows = await ctx.db.setting.findMany({ where: { key: { in: ['acceleration', 'hardwareDecode', 'maxResolution', 'maxBitrate',
    'adaptive', 'softwareThreads', 'throttleSeconds', 'allowHevc', 'allowAv1', 'tvmazeEnabled', 'anilistEnabled', 'imdbEnabled', 'metadataPriority', 'artworkPriority', 'tmdbToken', 'fanartKey', 'fanartPersonalKey', 'musicbrainzContact', 'scanIntervalMinutes', 'serverName'] } } });
  const overrides = new Map(rows.map(row => [row.key, row.value]));
  const video: VideoSettings = {
    acceleration: engines.catch(ctx.config.TRANSCODE_ACCELERATION).parse(overrides.get('acceleration')),
    hardwareDecode: overrides.get('hardwareDecode') !== 'false',
    maxResolution: resolution.catch(ctx.config.TRANSCODE_MAX_RESOLUTION).parse(Number(overrides.get('maxResolution'))),
    maxBitrate: Number(overrides.get('maxBitrate') ?? ctx.config.TRANSCODE_MAX_BITRATE),
    adaptive: overrides.get('adaptive') !== 'false',
    softwareThreads: Number(overrides.get('softwareThreads') ?? 3),
    throttleSeconds: Number(overrides.get('throttleSeconds') ?? 90),
    allowHevc: overrides.get('allowHevc') !== 'false',
    allowAv1: overrides.get('allowAv1') !== 'false'
  };
  return {
    serverName: overrides.get('serverName') || 'UmbraStream',
    video,
    tvmazeEnabled: overrides.get('tvmazeEnabled') !== 'false',
    anilistEnabled: overrides.get('anilistEnabled') === 'true',
    imdbEnabled: overrides.get('imdbEnabled') !== 'false',
    metadataPriority: overrides.get('metadataPriority') === 'local' ? 'local' as const : 'provider' as const,
    artworkPriority: overrides.get('artworkPriority') === 'local' ? 'local' as const : 'provider' as const,
    tmdbToken: overrides.get('tmdbToken') ?? ctx.config.TMDB_TOKEN,
    fanartKey: overrides.get('fanartKey') ?? ctx.config.FANART_PROJECT_KEY,
    fanartPersonalKey: overrides.get('fanartPersonalKey') ?? ctx.config.FANART_PERSONAL_KEY,
    musicbrainzContact: overrides.get('musicbrainzContact') ?? ctx.config.MUSICBRAINZ_CONTACT,
    scanIntervalMinutes: Number(overrides.get('scanIntervalMinutes') ?? ctx.config.SCAN_INTERVAL_MINUTES)
  };
}
