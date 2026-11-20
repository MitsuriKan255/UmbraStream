import { describe, expect, it, vi } from 'vitest';
import type { Playback } from '../../../packages/shared';
import { initialTracks, seriesSelection } from '../../web/src/features/player/options';
import { videoProfiles, type VideoSettings } from '../src/modules/transcode/profiles.js';
import { transcodeCommand } from '../src/modules/transcode/command.js';

const policy: VideoSettings = { acceleration: 'auto', maxResolution: 2160, maxBitrate: 20, softwareThreads: 3, adaptive: true,
  hardwareDecode: true, allowHevc: true, allowAv1: true };

it('recuerda audio y clase de subtítulo aunque cambien los índices y códigos del idioma', () => {
  vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
  vi.stubGlobal('localStorage', { getItem: () => null });
  try {
    const first = {
      maxResolution: 2160,
      audio: [{ index: 2, language: 'jpn', label: 'Japonés' }],
      subtitles: [
        { language: 'eng', label: 'English Full' },
        { language: 'spa', label: 'Carteles y canciones', forced: true }
      ]
    } as Playback;
    const saved = seriesSelection(first, { ...initialTracks('profile', first), audio: 2, subtitle: 1 });
    const next = {
      maxResolution: 2160,
      audio: [{ index: 5, language: 'es', label: 'Español', default: true }, { index: 8, language: 'ja', label: 'Original' }],
      subtitles: [
        { language: 'es', label: 'Signs & Songs' }, { language: 'spa', label: 'Español' },
        { language: 'spa', label: 'Forzados' }
      ]
    } as Playback;
    expect(saved.subtitle?.kind).toBe('signs');
    expect(initialTracks('profile', next, undefined, saved)).toMatchObject({ audio: 8, subtitle: 0, rememberSeries: true });
    expect(initialTracks('profile', next, undefined, { ...saved, subtitle: { language: 'es', label: 'Forced', kind: 'forced' } }).subtitle).toBe(2);
    expect(initialTracks('profile', next, undefined, { ...saved, subtitle: null }).subtitle).toBe(-1);
  } finally { vi.unstubAllGlobals(); }
});

describe('perfiles de reproducción', () => {
  it('crea comandos propios para Intel Quick Sync y AMD AMF sin aplicar opciones de VideoToolbox', () => {
    const source = { id: 'win', absolute: 'C:/Vídeos/Episodio.mkv', modifiedMs: 0, technical: { video: 'hevc', height: 2160, width: 3840,
      audioTracks: [], subtitles: [] } };
    for (const [encoder, vendor, setting] of [
      ['hevc_qsv', '0x8086', '-async_depth'], ['hevc_amf', '0x1002', '-usage']
    ]) {
      const args = transcodeCommand(source, 'hevc', { encoder, hardware: true, decode: true }, policy, 2160);
      expect(args).toEqual(expect.arrayContaining([encoder, 'd3d11va=nova:,vendor_id=' + vendor, '-hwaccel_device', 'nova', setting, 'C:/Vídeos/Episodio.mkv']));
      expect(args).not.toContain('-allow_sw');
      expect(args).not.toContain('videotoolbox');
    }
  });
  it('genera hasta 2160p con el presupuesto de bitrate y sin ampliar una fuente pequeña', () => {
    expect(videoProfiles(3840, 2160, 2160, 20, true, 'h264').map(row => row.height)).toEqual([720, 1080, 2160]);
    expect(videoProfiles(3840, 2160, 2160, 20, true, 'h264').at(-1)).toEqual({ width: 3840, height: 2160, bitrate: 20000 });
    expect(videoProfiles(640, 359, 2160, 20, true, 'h264')).toEqual([{ width: 640, height: 358, bitrate: 1200 }]);
  });
  it('usa fMP4, marca la pista pedida como predeterminada y no deja a VideoToolbox usar software silenciosamente', () => {
    const source = { id: 'test', absolute: '/media/example.mkv', modifiedMs: 0,
      technical: { height: 2160, width: 3840, video: 'hevc', range: 'HDR10' as const, subtitles: [],
        audioTracks: [{ index: 1, codec_type: 'audio', disposition: { default: 1 }, tags: { language: 'eng' } },
          { index: 2, codec_type: 'audio', tags: { language: 'jpn' } }] } };
    const result = transcodeCommand(source, 'hevc', { encoder: 'hevc_videotoolbox', hardware: true, decode: true }, policy, 2160, 2);
    expect(result).toEqual(expect.arrayContaining(['hevc_videotoolbox', '-hwaccel', 'videotoolbox', 'fmp4', 'hvc1', 'smpte2084']));
    expect(result[result.indexOf('-allow_sw') + 1]).toBe('0');
    expect(result[result.indexOf('-var_stream_map') + 1]).toContain('a:1,agroup:sound,default:yes,language:jpn');
    expect(result.some(arg => arg.endsWith('format=p010le'))).toBe(true);
  });
});
