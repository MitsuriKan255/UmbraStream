import { ffInput, type Stream, type Technical } from '../scanning/probe.js';
import { hardwareOptions, videoProfiles, type Codec, type Resolution, type VideoSettings } from './profiles.js';

export type VideoSource = { id: string; absolute: string; modifiedMs: number; technical: Technical; bitrate?: number };
export type Attempt = { encoder: string; hardware: boolean; decode: boolean; copyAudio?: boolean; toneMap?: 'videotoolbox' | 'software' };

export type TranscodeOptions = { surround?: boolean; dialog?: boolean; subtitle?: number };

export function compatibleAac(track: Stream, maximumChannels = 2) {
  return track.codec_name === 'aac' && track.profile === 'LC' && Boolean(track.channels && track.channels <= maximumChannels);
}

export function transcodeCommand(source: VideoSource, codec: Codec, attempt: Attempt, settings: VideoSettings, maximum: Resolution, selectedAudio?: number, offset = 0, output: TranscodeOptions = {}) {
  const tech = source.technical;
  const audios = (tech.audioTracks ?? []).slice(0, 8);
  const defaultAudio = audios.find(track => track.index === selectedAudio) ?? audios.find(track => track.disposition?.default) ?? audios[0];
  const args = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-threads', String(settings.softwareThreads)];
  if (attempt.decode && /_(qsv|amf)$/.test(attempt.encoder)) {
    const vendor = attempt.encoder.endsWith('_qsv') ? '0x8086' : '0x1002';
    args.push('-init_hw_device', 'd3d11va=nova:,vendor_id=' + vendor, '-hwaccel', 'd3d11va', '-hwaccel_device', 'nova');
  } else if (attempt.decode) args.push('-hwaccel', 'videotoolbox');
  if (attempt.toneMap === 'videotoolbox') args.push('-hwaccel_output_format', 'videotoolbox_vld');
  if (offset > 0) args.push('-ss', String(offset));
  args.push(...ffInput(source.absolute), '-map_metadata', '-1', '-map_chapters', '-1');
  const variants: string[] = [];
  if (tech.video && attempt.encoder === 'copy') {
    args.push('-map', '0:V:0', '-c:v', 'copy');
    if (tech.video === 'hevc') args.push('-tag:v', 'hvc1');
    variants.push('v:0' + (audios.length ? ',agroup:sound' : ''));
  } else if (tech.video) {
    const profiles = videoProfiles(tech.width, tech.height, maximum, settings.maxBitrate, settings.adaptive && output.subtitle === undefined, codec);
    const preserveHdr = !attempt.toneMap && (tech.range === 'HDR10' || tech.range === 'HDR10+' || tech.range === 'HLG') && codec !== 'h264';
    const pix = preserveHdr ? (attempt.hardware ? 'p010le' : 'yuv420p10le') : (attempt.hardware ? 'nv12' : 'yuv420p');
    for (const [index, { width, height, bitrate }] of profiles.entries()) {
      const scale = `scale=${width}:${height}:force_original_aspect_ratio=decrease:force_divisible_by=2,format=${pix}`;
      const tone = attempt.toneMap === 'videotoolbox'
        ? 'scale_vt=color_matrix=bt709:color_primaries=bt709:color_transfer=bt709,hwdownload,format=p010le,'
        : attempt.toneMap === 'software'
          ? 'zscale=transfer=linear:npl=100,format=gbrpf32le,tonemap=mobius,zscale=primaries=bt709:transfer=bt709:matrix=bt709:range=limited,'
          : '';
      if (output.subtitle === undefined) args.push('-map', '0:V:0', '-filter:v:' + index, tone + scale);
      else if (tone) args.push('-filter_complex',
        '[0:V:0]' + tone.slice(0, -1) + '[base];[base][0:' + output.subtitle + ']overlay,' + scale + '[captioned]', '-map', '[captioned]');
      else args.push('-filter_complex', '[0:V:0][0:' + output.subtitle + ']overlay,' + scale + '[captioned]', '-map', '[captioned]');
      args.push('-maxrate:v:' + index, bitrate + 'k', '-bufsize:v:' + index, bitrate * 2 + 'k');
      if (attempt.encoder === 'libsvtav1') args.push('-crf:v:' + index, '34');
      else args.push('-b:v:' + index, bitrate + 'k');
      variants.push('v:' + index + (audios.length ? ',agroup:sound' : ''));
    }
    args.push('-c:v', attempt.encoder, '-filter_threads', '2', '-threads:v', String(settings.softwareThreads), '-g', '96', '-force_key_frames', 'expr:gte(t,n_forced*4)');
    if (attempt.hardware) args.push(...hardwareOptions(attempt.encoder));
    else if (codec === 'av1') {
      if (attempt.encoder === 'libsvtav1') args.push('-preset', '9');
      else args.push('-cpu-used', '8', '-row-mt', '1', '-lag-in-frames', '0');
    } else {
      args.push('-preset', 'ultrafast');
      if (codec === 'h264') args.push('-sc_threshold', '0');
      if (codec === 'hevc') args.push('-x265-params', 'pools=' + Math.min(settings.softwareThreads, 2) + ':log-level=error:open-gop=0');
    }
    if (codec === 'hevc') args.push('-tag:v', 'hvc1', '-profile:v', preserveHdr ? 'main10' : 'main');
    if (attempt.toneMap) args.push('-color_trc', 'bt709', '-color_primaries', 'bt709', '-colorspace', 'bt709', '-color_range', 'tv');
    if (preserveHdr) args.push('-color_trc', tech.range === 'HLG' ? 'arib-std-b67' : 'smpte2084', '-color_primaries', 'bt2020', '-colorspace', 'bt2020nc');
  }
  for (const [index, audio] of (tech.video ? audios : defaultAudio ? [defaultAudio] : []).entries()) {
    args.push('-map', '0:' + audio.index);
    const channels = output.surround && !output.dialog ? Math.max(1, Math.min(8, audio.channels ?? 2)) : 2;
    if (attempt.copyAudio && !output.dialog && compatibleAac(audio, channels)) args.push('-c:a:' + index, 'copy');
    else {
      args.push('-c:a:' + index, 'aac', '-b:a:' + index, (channels > 2 ? channels * 56 : 160) + 'k', '-ac:a:' + index, String(channels));
      if (output.dialog) args.push('-af:a:' + index, 'aformat=channel_layouts=stereo,acompressor=threshold=0.125:ratio=3:makeup=1.5');
    }
    const label = audio.tags?.language && /^[a-zA-Z0-9-]{2,15}$/.test(audio.tags.language) ? audio.tags.language : 'und';
    variants.push('a:' + index + (tech.video ? ',agroup:sound,default:' + (audio === defaultAudio ? 'yes' : 'no') + ',language:' + label : ''));
  }
  return [...args, '-max_muxing_queue_size', '1024', '-f', 'hls', '-hls_time', '4', '-hls_playlist_type', 'event',
    '-hls_flags', 'independent_segments+temp_file', '-hls_segment_type', 'fmp4', '-hls_fmp4_init_filename', 'init_%v.mp4',
    '-hls_segment_filename', 'v%v/seg%06d.m4s', '-master_pl_name', 'master.m3u8', '-var_stream_map', variants.join(' '), 'v%v/index.m3u8'];
}
