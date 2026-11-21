import { NovaIcon } from '../../components/NovaIcon';
import { ArrowLeft, AudioLines, Captions, ChevronRight, Gauge, Info, ListVideo, Maximize, Minimize, Monitor, RotateCcw, RotateCw, SkipForward, Volume2, VolumeX, SlidersHorizontal } from 'lucide-react';
import { useEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import type Hls from 'hls.js';
import type { Detail, HlsStatus, Playback, SeriesTracks, TranscodeCodec, UserPreferences } from '../../../../../packages/shared';
import { Art, Message, Skeleton } from '../../components/ui';
import { api, ApiError, errorText, useResource } from '../../lib/api';
import { clock, videoEngineLabel } from '../../lib/format';
import { PlaybackSetup } from './PlaybackSetup';
import { PlaybackDiagnostic } from './PlaybackDiagnostic';
import { Timeline } from './Timeline';
import { audioTitle, automaticVersion, browserCodecs, captionClass, initialTracks, isDirect, language, playbackLimits, rememberTracks, seriesSelection, sourceLabel, videoNames } from './options';
import { nativePlayer, nativeRequest, type NativeEvent } from './native';

type Video = HTMLVideoElement & { audioTracks?: { length: number; [key: number]: { label: string; language: string; enabled: boolean } } };
type Choice = { index: number; label: string };
type Stage = 'idle' | 'connecting' | 'waiting' | 'ready';

const tabConsumer = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');

function saved(data: Detail) {
  const value = data.activity;
  return value && !value.watched && value.position > 3 && (data.duration === null || value.position < data.duration - 1) ? value.position : 0;
}

function MediaPlayer({ accountId, item, manifest, intent, retry, preferences, autoplay, chooseVersion, series, seriesPath, diagnostic }: {
  accountId: string; item: Detail; manifest: Playback; intent: string | null; retry: () => void; preferences?: UserPreferences; autoplay: boolean;
  chooseVersion: (id: string) => void; series?: SeriesTracks; seriesPath?: string; diagnostic: boolean;
}) {
  const navigate = useNavigate();
  const video = useRef<Video>(null);
  const frame = useRef<HTMLDivElement>(null);
  const hls = useRef<Hls | undefined>(undefined);
  const lastSaved = useRef(0);
  const reconnectCount = useRef(0);
  const reconnectAt = useRef(0);
  const heartbeat = useRef<() => void>(() => {});
  const [reconnecting, setReconnecting] = useState(false);
  const lastPosition = useRef(0);
  const started = useRef(false);
  const completed = useRef(false);
  const pendingSeek = useRef<number | null>(null);
  const latestTime = useRef(0);
  const offset = useRef(0);
  const jumpTimer = useRef<number | undefined>(undefined);
  const playAfterJump = useRef<boolean | undefined>(undefined);
  const [streamOffset, setStreamOffset] = useState(0);
  const [reason, setReason] = useState('');
  const touch = useRef({ when: 0, at: 0 });
  const autoHide = useRef<number | undefined>(undefined);
  const requestedPlay = useRef(false);
  const resume = diagnostic ? 0 : saved(item);
  const seriesChoice = useRef(series);
  const trackSave = useRef(Promise.resolve());
  const [forceConversion, setForceConversion] = useState(false);
  const [diagnosticRun, setDiagnosticRun] = useState<number>();
  const [statusPath, setStatusPath] = useState<string>();
  const native = useRef(diagnostic || manifest.mime.startsWith('audio/') ? undefined : nativePlayer()).current;
  const [nativeAt, setNativeAt] = useState<number | null>(null);
  const [startAt, setStartAt] = useState<number | null>(autoplay && !native ? resume : null);
  const [options, setOptions] = useState(() => initialTracks(accountId, manifest, preferences, series));
  const startingTracks = useRef({ audio: options.audio, subtitle: options.subtitle });
  const [compatible, setCompatible] = useState<TranscodeCodec[]>([]);
  const [output, setOutput] = useState<HlsStatus>();
  const defaultAudio = (manifest.audio.find(track => track.default) ?? manifest.audio[0])?.index;
  const info = sourceLabel(manifest.video, manifest.height, manifest.range);
  useEffect(() => {
    if (video.current) setCompatible(browserCodecs(video.current).filter(codec => manifest.outputCodecs.includes(codec)));
  }, [manifest.outputCodecs]);
  const [stage, setStage] = useState<Stage>('idle');
  const [error, setError] = useState('');
  const [progressError, setProgressError] = useState('');
  const [position, setPosition] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [length, setLength] = useState(manifest.duration ?? 0);
  const [paused, setPaused] = useState(true);
  const [ended, setEnded] = useState(false);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [rate, setRate] = useState(1);
  const [visible, setVisible] = useState(true);
  const [mode, setMode] = useState<'direct' | 'hls'>();
  const [full, setFull] = useState(false);
  const [subtitle, setSubtitle] = useState(-1);
  const [failedStyled, setFailedStyled] = useState<string>();
  const [styledReady, setStyledReady] = useState<string>();
  const chaptersMenu = useRef<HTMLDetailsElement>(null);
  const [qualities, setQualities] = useState<Choice[]>([]);
  const [audioOptions, setAudioOptions] = useState<Choice[]>([]);
  const [quality, setQuality] = useState(-1);
  const [audio, setAudio] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const audioOnly = manifest.mime.startsWith('audio/');
  const expectedDuration = manifest.duration ?? 0;
  const limits = playbackLimits(manifest, preferences);
  const bitmap = manifest.generated ? undefined : manifest.subtitles[options.subtitle]?.bitmap;
  const rewind = preferences?.rewind ?? 10;
  const forward = preferences?.forward ?? 10;
  const captionError = useRef(false);

  heartbeat.current = () => {
    const node = video.current;
    if (!mode || startAt === null || !node || !started.current || ended) return;
    const platform = navigator.userAgent.match(/iPhone|iPad|Android|Macintosh|Windows|Linux/)?.[0] ?? 'Navegador';
    const report = { tab: tabConsumer, mediaId: item.id, mode: mode === 'direct' ? 'direct' : output?.remux ? 'remux' : 'transcode',
      codec: output?.codec ?? manifest.video ?? undefined, height: node.videoHeight || undefined,
      engine: output && !output.remux ? videoEngineLabel(output.encoder) : undefined,
      reason, paused: node.paused, position: Math.max(0, node.currentTime + offset.current), device: platform === 'Macintosh' ? 'Mac' : platform };
    void api('/api/me/playback-session', { method: 'PUT', body: report }).catch(() => undefined);
  };
  useEffect(() => {
    const timer = window.setInterval(() => heartbeat.current(), 7000);
    const end = () => { void api('/api/me/playback-session/' + tabConsumer, { method: 'DELETE', keepalive: true }).catch(() => undefined); };
    window.addEventListener('pagehide', end);
    return () => { window.clearInterval(timer); window.removeEventListener('pagehide', end); end(); };
  }, [item.id]);

  function reportProgress(force = false, markEnded = false, keepalive = false, node = video.current) {
    if (diagnostic) return;
    if (markEnded && expectedDuration && latestTime.current < expectedDuration - Math.max(4, expectedDuration * 0.05)) return;
    if (markEnded) completed.current = true;
    if (!node || !started.current || pendingSeek.current !== null || completed.current && !markEnded) return;
    const now = Date.now();
    const clockTime = node.currentTime + offset.current;
    const thresholdCrossed = lastPosition.current <= 3 && clockTime > 3.2;
    if (!force && !thresholdCrossed && now - lastSaved.current < 6500) return;
    lastSaved.current = now;
    lastPosition.current = clockTime;
    const duration = manifest.duration ?? (Number.isFinite(node.duration) ? node.duration : 0);
    return api('/api/me/progress/' + item.id, { method: 'PUT', keepalive, body: {
      duration, position: clockTime, completed: markEnded, version: manifest.progressVersion ?? manifest.fileId
    } }).then(() => setProgressError('')).catch(error => { if (!keepalive) setProgressError(errorText(error)); });
  }

  function leave(event: MouseEvent<HTMLAnchorElement>, destination: string) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const saving = reportProgress(true, false, true);
    if (!saving) return;
    event.preventDefault();
    let timeout: ReturnType<typeof setTimeout>;
    const limit = new Promise<void>(resolve => { timeout = setTimeout(resolve, 1200); });
    void Promise.race([saving, limit]).then(() => {
      clearTimeout(timeout);
      navigate(destination);
    });
  }

  function sync() {
    const node = video.current;
    if (!node) return;
    const end = node.seekable.length ? node.seekable.end(node.seekable.length - 1) : Number.isFinite(node.duration) ? node.duration : 0;
    setBuffered(node.buffered.length ? node.buffered.end(node.buffered.length - 1) + offset.current : offset.current);
    if (!expectedDuration && Number.isFinite(node.duration)) setLength(node.duration);
    const target = pendingSeek.current;
    if (target !== null && target >= offset.current && node.readyState >= 1 && end > 0 && end + .2 >= target - offset.current) {
      try { node.currentTime = Math.max(0, Math.min(target - offset.current, end - 0.05)); pendingSeek.current = null; window.clearTimeout(jumpTimer.current); }
      catch { return; }
      if (requestedPlay.current) void node.play().catch(() => setPaused(true));
    }
    if (pendingSeek.current === null && node.readyState >= 1 && !node.error) setStage('ready');
  }

  useEffect(() => {
    const node = video.current;
    if (!node || startAt === null) return;
    const controller = new AbortController();
    let player: Hls | undefined;
    let fallback = false;
    let autoplay = false;
    let recovery = 0;
    let initialAudioApplied = false;
    let usingRemux = false;
    let loadingVideo = false;
    let reconnectTimer: number | undefined;
    const seekTo = attempt > 0 ? latestTime.current : startAt;
    offset.current = 0;
    setStreamOffset(0);
    setBuffered(0);
    setReason('');
    setMode(undefined);
    setOutput(undefined);
    if (diagnostic) setStatusPath(undefined);
    setError('');
    setSubtitle(options.subtitle);
    setEnded(false);
    setQualities([]);
    setAudioOptions([]);
    setAudio(0);
    setQuality(-1);
    setStage('connecting');
    pendingSeek.current = seekTo > 0 ? seekTo : null;
    requestedPlay.current = playAfterJump.current ?? true;
    playAfterJump.current = undefined;
    setPosition(seekTo);
    completed.current = false;

    function reconnect() {
      if (controller.signal.aborted || reconnectTimer !== undefined) return true;
      if (reconnectCount.current >= 4) return false;
      const current = node!.currentTime + offset.current;
      if (node!.readyState >= 1 && pendingSeek.current === null) latestTime.current = current;
      reconnectAt.current = latestTime.current;
      playAfterJump.current = requestedPlay.current;
      setReconnecting(true);
      setStage('connecting');
      const delay = [1000, 2000, 4000, 8000][reconnectCount.current++];
      reconnectTimer = window.setTimeout(() => {
        reconnectTimer = undefined;
        setAttempt(value => value + 1);
      }, delay);
      return true;
    }
    function online() {
      if (reconnectTimer === undefined) return;
      window.clearTimeout(reconnectTimer);
      reconnectTimer = undefined;
      setAttempt(value => value + 1);
    }
    window.addEventListener('online', online);
    window.addEventListener('offline', reconnect);

    function attemptPlay() {
      if (controller.signal.aborted) return;
      sync();
      setReconnecting(false);
      if (pendingSeek.current !== null) setStage('waiting');
      else if (!autoplay && requestedPlay.current) {
        autoplay = true;
        void node!.play().catch(() => setPaused(true));
      }
    }

    function retryWithoutCopy() {
      if (!usingRemux || controller.signal.aborted) return false;
      usingRemux = false;
      player?.destroy();
      player = undefined;
      if ((node?.currentTime ?? 0) > 0) pendingSeek.current = node!.currentTime + offset.current;
      fallback = false;
      recovery = 0;
      initialAudioApplied = false;
      void transcode(false);
      return true;
    }

    async function transcode(allowRemux = true) {
      if (fallback || controller.signal.aborted) return;
      fallback = true;
      loadingVideo = true;
      setMode('hls');
      setStage('connecting');
      setError('');
      autoplay = false;
      try {
        const root = '/api/playback/' + item.id + '/hls?version=' + manifest.fileId;
        const { default: HLS } = await import('hls.js');
        if (controller.signal.aborted || !node) return;
        const mse = HLS.isSupported();
        const supported = browserCodecs(node);
        const preferred = preferences?.codec;
        const codec = options.codec === 'auto' && preferred && preferred !== 'auto' && supported.includes(preferred) && manifest.outputCodecs.includes(preferred)
          ? preferred : options.codec;
        const target = pendingSeek.current ?? seekTo;
        const start = expectedDuration && target > 12 ? Math.floor((target - 2) / 4) * 4 : 0;
        const body = { codec, supported, consumer: tabConsumer, offset: start, remux: allowRemux && !forceConversion,
          ...(bitmap !== undefined ? { subtitle: bitmap } : {}), ...(limits.bitrate ? { maxBitrate: limits.bitrate } : {}),
          sdr: limits.sdr, surround: preferences?.audioMode === 'surround', dialog: preferences?.audioMode === 'dialog',
          ...(options.maximum !== 'auto' ? { resolution: options.maximum } : {}),
          ...((audioOnly || !mse) && options.audio >= 0 && options.audio !== defaultAudio ? { audio: options.audio } : {}) };
        let result;
        for (let attempt = 0; !result; attempt++) {
          try { result = await api<{ status: string; manifest: string }>(root, { method: 'POST', body, signal: controller.signal }); }
          catch (error) {
            if (!(error instanceof ApiError) || error.status !== 503 || attempt >= 9 || controller.signal.aborted) throw error;
            await new Promise(resolve => setTimeout(resolve, 1500));
          }
        }
        if (diagnostic) setStatusPath(result.status);
        for (let poll = 0; poll < 120; poll++) {
          if (controller.signal.aborted) return;
          const status = await api<HlsStatus>(result.status, { signal: controller.signal });
          const { state } = status;
          usingRemux = status.remux;
          if (state === 'failed') {
            if (retryWithoutCopy()) return;
            throw new Error('FFmpeg no pudo preparar este archivo.');
          }
          if (state === 'ready') {
            offset.current = status.offset;
            setStreamOffset(status.offset);
            setOutput(status);
            break;
          }
          if (poll === 119) throw new Error('El servidor tardó demasiado en preparar el vídeo.');
          await new Promise(resolve => setTimeout(resolve, 750));
        }
        if (controller.signal.aborted || !node) return;
        loadingVideo = false;
        if (!mse) {
          if (!node.canPlayType('application/vnd.apple.mpegurl')) throw new Error('Tu navegador no admite este modo de reproducción.');
          node.src = result.manifest;
          node.load();
          return;
        }
        player = new HLS({ startPosition: 0, lowLatencyMode: false, maxBufferLength: 25, maxMaxBufferLength: 45 });
        hls.current = player;
        player.on(HLS.Events.MANIFEST_PARSED, () => {
          if (!player) return;
          setQualities(player.levels.map((level, index) => ({ index, label: level.height ? level.height + 'p' : 'Calidad ' + (index + 1) })));
        });
        const tracks = () => {
          if (!player) return;
          const entries = player.audioTracks;
          setAudioOptions(entries.map((track, index) => ({
            index, label: manifest.audio[index] ? audioTitle(manifest.audio[index], index) : language(track.lang || track.name || 'und')
          })));
          if (!initialAudioApplied && entries.length) {
            initialAudioApplied = true;
            const selection = manifest.audio.findIndex(track => track.index === options.audio);
            if (selection >= 0 && selection < entries.length) {
              player.audioTrack = selection;
              setAudio(selection);
            }
          }
        };
        player.on(HLS.Events.AUDIO_TRACKS_UPDATED, tracks);
        player.on(HLS.Events.AUDIO_TRACK_SWITCHED, (_, data) => setAudio(data.id));
        player.on(HLS.Events.LEVEL_UPDATED, () => sync());
        player.on(HLS.Events.ERROR, (_, value) => {
          if (!value.fatal || controller.signal.aborted) return;
          if (value.type === HLS.ErrorTypes.NETWORK_ERROR && reconnect()) return;
          if (value.type === HLS.ErrorTypes.MEDIA_ERROR && recovery++ === 0) player?.recoverMediaError();
          else if (!retryWithoutCopy()) { setError('Se interrumpió la reproducción HLS.'); setStage('idle'); }
        });
        player.loadSource(result.manifest);
        player.attachMedia(node);
      } catch (error) {
        loadingVideo = false;
        if (!controller.signal.aborted && (!(error instanceof ApiError) || error.status !== 0 || !reconnect())) {
          setReconnecting(false); setError(errorText(error)); setStage('idle');
        }
      }
    }

    const failed = () => {
      if (controller.signal.aborted || !node?.error || loadingVideo) return;
      if ((node.error.code === MediaError.MEDIA_ERR_NETWORK || !navigator.onLine) && reconnect()) return;
      if (!fallback) {
        setReason('El navegador no pudo reproducir el archivo original.');
        if (node.currentTime > 0) pendingSeek.current = node.currentTime;
        void transcode();
      } else if (!retryWithoutCopy()) { setError('El navegador no pudo reproducir el vídeo preparado.'); setStage('idle'); }
    };
    const metadata = () => {
      const native = node.audioTracks;
      if (native && native.length > 1) {
        setAudioOptions(Array.from({ length: native.length }, (_, index) => ({ index, label: language(native[index].label || native[index].language || 'Pista ' + (index + 1)) })));
        setAudio(Array.from({ length: native.length }, (_, index) => index).find(index => native[index].enabled) ?? 0);
      }
      node.playbackRate = rate;
      attemptPlay();
    };
    node.addEventListener('error', failed);
    node.addEventListener('loadedmetadata', metadata);
    node.addEventListener('canplay', attemptPlay);
    const limitedResolution = options.maximum !== 'auto' && (manifest.height ?? 0) > options.maximum;
    const otherAudio = options.audio >= 0 && options.audio !== defaultAudio;
    const requestedCodec = options.codec !== 'auto' && options.codec !== manifest.video;
    const limitedBitrate = limits.bitrate > 0 && (manifest.bitrate ?? 0) > limits.bitrate;
    const outputSdr = limits.sdr && Boolean(manifest.range && manifest.range !== 'SDR');
    const adjustAudio = preferences?.audioMode === 'dialog' || preferences?.audioMode === 'stereo' && (manifest.audio.find(track => track.index === options.audio)?.channels ?? 0) > 2;
    if (!forceConversion && !limitedResolution && !otherAudio && !requestedCodec && !limitedBitrate && !outputSdr && !adjustAudio && bitmap === undefined && isDirect(node, manifest)) {
      setMode('direct');
      setReason('El navegador admite el archivo, sus códecs y la pista seleccionada.');
      node.src = manifest.direct;
      node.load();
    } else {
      setReason(forceConversion ? 'Conversión solicitada para la prueba.' : limitedResolution ? 'La resolución supera el límite elegido.' : otherAudio ? 'Se ha elegido otra pista de audio.'
        : requestedCodec ? 'Se ha solicitado otro códec.' : bitmap !== undefined ? 'Subtítulos de imagen integrados en el vídeo.'
          : outputSdr ? 'Conversión de HDR a SDR para esta pantalla.' : limitedBitrate ? 'El archivo supera el límite de bitrate.'
            : adjustAudio ? (preferences?.audioMode === 'dialog' ? 'Mezcla estéreo con realce de diálogos.' : 'Mezcla de audio en estéreo.') : 'El navegador necesita un formato compatible con HLS.');
      void transcode();
    }
    return () => {
      reportProgress(true, false, true, node);
      controller.abort();
      window.clearTimeout(reconnectTimer);
      window.removeEventListener('online', online);
      window.removeEventListener('offline', reconnect);
      node.removeEventListener('error', failed);
      node.removeEventListener('loadedmetadata', metadata);
      node.removeEventListener('canplay', attemptPlay);
      player?.destroy();
      if (hls.current === player) hls.current = undefined;
      node.removeAttribute('src');
      node.load();
    };
  }, [item.id, manifest, startAt, attempt]);

  useEffect(() => {
    const save = () => reportProgress(true, false, true);
    const screen = () => setFull(document.fullscreenElement === frame.current);
    window.addEventListener('pagehide', save);
    document.addEventListener('fullscreenchange', screen);
    return () => { window.removeEventListener('pagehide', save); document.removeEventListener('fullscreenchange', screen); window.clearTimeout(autoHide.current); window.clearTimeout(jumpTimer.current); };
  }, [item.id, manifest]);

  const selectedStyled = manifest.subtitles[subtitle]?.styled;
  const styled = startAt !== null && selectedStyled && failedStyled !== selectedStyled ? selectedStyled : undefined;
  useEffect(() => {
    const node = video.current;
    if (!node) return;
    Array.from(node.textTracks).forEach((track) => { track.mode = Number((track as TextTrack & { id: string }).id) === subtitle && !styled && startAt !== null ? 'showing' : 'disabled'; });
  }, [subtitle, styled, stage, attempt, startAt, streamOffset]);
  useEffect(() => {
    const node = video.current;
    if (!styled || !node) return;
    let active = true;
    let dispose: (() => Promise<void>) | undefined;
    let timeout: number | undefined;
    void import('./ass').then(async ({ mountAss }) => {
      if (!active) return;
      const renderer = mountAss(node, styled, manifest.fonts, streamOffset);
      dispose = () => renderer.destroy();
      await Promise.race([renderer.ready, new Promise<void>((_, reject) => {
        timeout = window.setTimeout(() => reject(new Error('ASS no disponible')), 6500);
      })]);
      if (active) setStyledReady(styled);
    }).catch(() => { if (active) setFailedStyled(styled); }).finally(() => window.clearTimeout(timeout));
    return () => { active = false; window.clearTimeout(timeout); void dispose?.().catch(() => undefined); };
  }, [styled, manifest.fonts, streamOffset]);

  function showControls() {
    setVisible(true);
    window.clearTimeout(autoHide.current);
    if (!video.current?.paused) autoHide.current = window.setTimeout(() => setVisible(false), 3700);
  }
  async function togglePlay() {
    const node = video.current;
    if (!node) return;
    if (!node.paused) { requestedPlay.current = false; node.pause(); return; }
    if (ended) { completed.current = false; setEnded(false); requestedPlay.current = true; seek(0); return; }
    requestedPlay.current = true;
    if (pendingSeek.current !== null) return;
    try { await node.play(); }
    catch (error) { setError(errorText(error)); }
    showControls();
  }
  function seek(value: number) {
    const node = video.current;
    if (!node || !Number.isFinite(value) || !length) return;
    const amount = Math.max(0, Math.min(value, Math.max(0, length - 0.2)));
    window.clearTimeout(jumpTimer.current);
    const end = node.seekable.length ? node.seekable.end(node.seekable.length - 1) + offset.current : offset.current;
    if (mode === 'hls' && (amount < offset.current || amount > end)) {
      requestedPlay.current = !node.paused || requestedPlay.current;
      pendingSeek.current = amount;
      node.pause();
      setStage('waiting');
      if (amount < offset.current || amount > end + 12) jumpTimer.current = window.setTimeout(() => {
        playAfterJump.current = requestedPlay.current;
        latestTime.current = amount;
        setAttempt(current => current + 1);
      }, 180);
    } else {
      pendingSeek.current = null;
      node.currentTime = amount - offset.current;
      setStage('ready');
      if (requestedPlay.current && node.paused) void node.play().catch(() => setPaused(true));
    }
    setPosition(amount);
    setEnded(false);
    completed.current = false;
    showControls();
  }

  async function fullscreen() {
    if (!frame.current) return;
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (frame.current.requestFullscreen) await frame.current.requestFullscreen();
      else (video.current as Video & { webkitEnterFullscreen?: () => void })?.webkitEnterFullscreen?.();
    } catch { setError('La pantalla completa no está disponible.'); }
  }
  function setLevel(value: number) {
    if (hls.current) hls.current.currentLevel = value;
    setQuality(value);
  }
  function selectAudio(value: number) {
    if (hls.current) hls.current.audioTrack = value;
    else if (video.current?.audioTracks) {
      const tracks = video.current.audioTracks;
      for (let index = 0; index < tracks.length; index++) tracks[index].enabled = index === value;
    }
    setAudio(value);
    const track = manifest.audio[value];
    if (track) {
      const selected = { ...options, audio: track.index };
      setOptions(selected);
      if (selected.rememberSeries) saveSeries(selected, 'audio');
    }
  }
  function amount(value: number) {
    if (!video.current) return;
    video.current.volume = Math.max(0, Math.min(1, value));
    video.current.muted = value === 0;
  }
  function gesture(event: PointerEvent<HTMLVideoElement>) {
    if (event.pointerType !== 'touch') return;
    const now = performance.now();
    const rect = event.currentTarget.getBoundingClientRect();
    const side = (event.clientX - rect.left) / rect.width < 0.5 ? -1 : 1;
    if (preferences?.doubleTap !== false && now - touch.current.when < 320 && touch.current.at === side) {
      touch.current.when = 0;
      seek(position + (side < 0 ? -rewind : forward));
    } else {
      touch.current = { when: now, at: side };
      setVisible(current => !current);
    }
  }
  function double(event: MouseEvent<HTMLVideoElement>) {
    if (preferences?.doubleTap === false || performance.now() - touch.current.when < 500) return;
    const rect = event.currentTarget.getBoundingClientRect();
    seek(position + (event.clientX - rect.left < rect.width / 2 ? -rewind : forward));
  }

  function saveSeries(selected: typeof options, changed?: 'audio' | 'subtitle') {
    if (!seriesPath || diagnostic || !selected.rememberSeries && !seriesChoice.current) return;
    const candidate = seriesSelection(manifest, selected);
    if (selected.rememberSeries && seriesChoice.current) {
      if (changed === 'audio' || !changed && selected.subtitle === startingTracks.current.subtitle) {
        candidate.subtitle = seriesChoice.current.subtitle;
      }
      if (changed === 'subtitle' || !changed && selected.audio === startingTracks.current.audio) {
        candidate.audio = seriesChoice.current.audio;
      }
    }
    if (selected.rememberSeries && JSON.stringify(candidate) === JSON.stringify(seriesChoice.current)) return;
    seriesChoice.current = selected.rememberSeries ? candidate : undefined;
    trackSave.current = trackSave.current.then(async () => {
      await api(seriesPath, selected.rememberSeries ? { method: 'PUT', body: candidate } : { method: 'DELETE', keepalive: true });
    }).catch(error => { setProgressError(errorText(error)); });
  }

  function begin(at: number) {
    if (diagnostic) {
      setStatusPath(undefined);
      setDiagnosticRun(performance.now());
    } else {
      rememberTracks(accountId, manifest, options);
      saveSeries(options);
      startingTracks.current = { audio: options.audio, subtitle: options.subtitle };
    }
    latestTime.current = at;
    reconnectCount.current = 0;
    setReconnecting(false);
    setError('');
    if (native) {
      native.play(nativeRequest(item, manifest, at, options.audio, options.subtitle));
      setNativeAt(at);
      return;
    }
    setStage('connecting');
    setAttempt(0);
    setStartAt(at);
  }
  function changeOptions() {
    void reportProgress(true);
    setDiagnosticRun(undefined);
    setStatusPath(undefined);
    window.clearTimeout(jumpTimer.current);
    setError('');
    setStage('idle');
    setStartAt(null);
  }

  const details = diagnostic ? '/admin/diagnostico' : '/media/' + item.id;
  const next = !diagnostic && item.next ? '/reproducir/' + item.next.id + '?resume=1' : null;
  const nativeHandoff = useRef(false);
  const currentOptions = useRef(options);
  currentOptions.current = options;
  useEffect(() => { if (autoplay && native) begin(resume); }, []);
  useEffect(() => {
    if (!native || nativeAt === null) return;
    const device = 'UmbraStream Player · ' + native.platform;
    const finish = (duration: number) => Math.max(4, duration * 0.05);
    let saved = { at: 0, position: -1, paused: true };
    let closed = false;
    const save = (position: number, duration: number, done = false, keepalive = false) => {
      if (position < 1 && !done) return;
      saved = { ...saved, at: Date.now(), position };
      return api('/api/me/progress/' + item.id, { method: 'PUT', keepalive, body: {
        duration: manifest.duration ?? duration, position, completed: done, version: manifest.progressVersion ?? manifest.fileId
      } }).then(() => setProgressError('')).catch(error => { if (!keepalive) setProgressError(errorText(error)); });
    };
    const beat = (position: number, paused: boolean) => void api('/api/me/playback-session', { method: 'PUT', body: {
      tab: tabConsumer, mediaId: item.id, mode: 'direct', codec: manifest.video ?? undefined, height: manifest.height ?? undefined,
      reason: 'Reproductor nativo de UmbraStream Player (mpv).', paused, position, device } }).catch(() => undefined);
    const end = () => void api('/api/me/playback-session/' + tabConsumer, { method: 'DELETE', keepalive: true }).catch(() => undefined);
    const ended = (position: number, duration: number) => Boolean(duration) && position >= duration - finish(duration);
    const handle = (event: Event) => {
      const data = (event as CustomEvent<NativeEvent>).detail;
      if (!data || data.id !== item.id || closed) return;
      if (data.type === 'progress') {
        latestTime.current = data.position;
        beat(data.position, data.paused);
        if (data.paused !== saved.paused || Math.abs(data.position - saved.position) > 1 && Date.now() - saved.at > 6000) void save(data.position, data.duration);
        saved.paused = data.paused;
      } else if (data.type === 'ended' || data.type === 'next') {
        latestTime.current = data.position;
        const done = ended(data.position, data.duration);
        void save(data.position, data.duration, done, true);
        if (next && (data.type === 'next' || preferences?.autoplay)) {
          nativeHandoff.current = true;
          navigate(next + '&auto=1', { replace: data.type === 'ended' });
        }
      } else if (data.type === 'closed') {
        closed = true;
        void save(data.position, data.duration, ended(data.position, data.duration), true);
        end();
        setNativeAt(null);
        navigate(details);
      } else if (data.type === 'error') {
        // Si mpv no puede abrir el archivo se usa el reproductor web desde el mismo punto.
        closed = true;
        end();
        setNativeAt(null);
        setReason('UmbraStream Player no pudo abrir el archivo: ' + data.message);
        const at = data.position > 1 ? data.position : nativeAt;
        latestTime.current = at;
        setStage('connecting');
        setAttempt(0);
        setStartAt(at);
      } else if (data.type === 'tracks') {
        const previous = currentOptions.current;
        const selected = { ...previous, audio: data.audio ?? previous.audio, subtitle: data.subtitle };
        setOptions(selected);
        setSubtitle(data.subtitle);
        rememberTracks(accountId, manifest, selected);
        if (selected.rememberSeries) saveSeries(selected, data.subtitle !== previous.subtitle ? 'subtitle' : 'audio');
      }
    };
    window.addEventListener('nova-native', handle);
    return () => {
      window.removeEventListener('nova-native', handle);
      if (!closed) {
        // Al pasar al siguiente episodio la posición final ya se guardó con el evento de mpv.
        if (!nativeHandoff.current) void save(latestTime.current, manifest.duration ?? 0, false, true);
        end();
        native.stop(nativeHandoff.current);
      }
    };
  }, [nativeAt]);
  const segment = manifest.chapters.find(chapter => (chapter.segment || chapter.intro) && position >= chapter.start && position < chapter.end - .3);
  const segmentKind = segment?.segment ?? 'intro';
  const segmentAction = (segmentKind === 'intro' ? preferences?.skipIntro : segmentKind === 'recap' ? preferences?.skipRecap : preferences?.skipCredits) ?? 'button';
  useEffect(() => {
    if (segment && segmentAction === 'auto' && !paused && !ended && stage === 'ready') seek(segment.end);
  }, [segment, segmentAction, paused, ended, stage]);
  return <div className={'player-page ' + captionClass(preferences)}>
    <header className="player-header"><Link className="icon-button" aria-label={diagnostic ? 'Volver al diagnóstico' : 'Volver a la ficha'} to={details} onClick={event => leave(event, details)}><ArrowLeft size={22} /></Link>
      <div><strong>{item.title}</strong>{item.parent && <small>{item.parent.title}{item.episode !== null && ' · T' + item.season + ' E' + item.episode}</small>}</div>
      <div className="player-header-info">
        {info && startAt !== null && <span className="source-chip">{info}</span>}
        {mode && startAt !== null && <span className="player-mode">{mode === 'direct' ? 'Directo' : output?.remux ? 'Remux' : 'HLS'}</span>}
        {output?.encoder && startAt !== null && <span className="player-output">{output.codec ? videoNames[output.codec] + ' · ' : ''}{output.remux ? 'Vídeo original' : videoEngineLabel(output.encoder)}</span>}
        {mode && startAt !== null && <details className="playback-info"><summary className="icon-button" aria-label="Información de reproducción"><Info size={18} /></summary>
          <div><strong>{mode === 'direct' ? 'Reproducción directa' : output?.remux ? 'Vídeo sin recodificar' : 'Transcodificación HLS'}</strong>
            <p>{reason}</p>{output && <small>{output.remux ? (output.audioCopied ? 'Vídeo original · se conservan las pistas AAC compatibles' : 'Vídeo original · salida de audio AAC') : videoEngineLabel(output.encoder) + (output.codec ? ' · ' + videoNames[output.codec] : '')}
              {streamOffset > 0 && ' · Preparado desde ' + clock(streamOffset)}</small>}</div></details>}
      </div>
    </header>
    <div ref={frame} className={'player-frame' + (audioOnly ? ' audio-frame' : '') + (startAt === null ? ' setup-frame' : '')}
      data-caption-mode={styled && styledReady === styled ? 'ass' : undefined} onPointerMove={event => { if (event.pointerType === 'mouse') showControls(); }} tabIndex={0}
      aria-label={preferences?.keyboard === false ? 'Reproductor multimedia' : 'Reproductor multimedia. Espacio pausa o reproduce, flechas para avanzar, F para pantalla completa.'}
      onKeyDown={event => {
        if (preferences?.keyboard === false || startAt === null || event.ctrlKey || event.altKey || event.metaKey || (event.target as HTMLElement).closest('button, input, select, a')) return;
        const key = event.key.toLowerCase();
        if (![' ','k','arrowleft','arrowright','arrowup','arrowdown','m','f'].includes(key)) return;
        event.preventDefault();
        if (key === ' ' || key === 'k') void togglePlay();
        if (key === 'arrowleft' || key === 'arrowright') seek(position + (key === 'arrowleft' ? -rewind : forward));
        if (key === 'arrowup' || key === 'arrowdown') amount(volume + (key === 'arrowup' ? 0.1 : -0.1));
        if (key === 'm' && video.current) video.current.muted = !muted;
        if (key === 'f') void fullscreen();
      }}>
      {audioOnly && <Art src={item.artwork} kind={item.kind} className="audio-cover" />}
      {!audioOnly && (startAt === null || stage === 'connecting') && <Art kind={item.kind} src={'/api/playback/' + item.id + '/art/still'} className="player-poster" />}
      <video ref={video} playsInline preload="metadata" aria-label={item.title} onPointerUp={gesture} onDoubleClick={double}
        onTimeUpdate={event => {
          if (pendingSeek.current !== null) { sync(); return; }
          const time = event.currentTarget.currentTime + offset.current;
          latestTime.current = time;
          setPosition(time);
          if (time >= 1) started.current = true;
          if (!event.currentTarget.paused && time >= 1) reportProgress();
          if (time > reconnectAt.current + 15) reconnectCount.current = 0;
        }} onProgress={sync} onDurationChange={sync} onPlaying={() => { setPaused(false); showControls(); }}
        onPause={() => { setPaused(true); setVisible(true); reportProgress(true); }}
        onVolumeChange={event => { setVolume(event.currentTarget.volume); setMuted(event.currentTarget.muted); }}
        onEnded={() => {
          if (!expectedDuration || latestTime.current >= expectedDuration - Math.max(4, expectedDuration * 0.05)) {
            setEnded(true);
            setVisible(true);
            if (completed.current) return;
            void reportProgress(true, true, true);
            if (next && preferences?.autoplay) navigate(next + '&auto=1', { replace: true });
          }
        }}>
        {manifest.subtitles.map((track, index) => track.bitmap === undefined && <track id={String(index)} kind="subtitles" label={track.label} key={track.src + ':' + streamOffset} srcLang={track.language} src={track.src + (streamOffset ? '&offset=' + streamOffset : '')}
          onError={() => { if (!captionError.current) { captionError.current = true; setProgressError('No se pudo cargar una pista de subtítulos.'); } }} />)}
      </video>
      {nativeAt !== null && <div className="player-state" role="status"><strong>Reproduciendo en UmbraStream Player</strong></div>}
      {startAt === null && nativeAt === null && <PlaybackSetup item={item} manifest={manifest} options={options} change={setOptions}
        position={latestTime.current > 3 ? latestTime.current : intent === '0' ? 0 : resume} start={begin} compatible={compatible}
        chooseRemember={!diagnostic && (!preferences || preferences.rememberTracks === 'device')} chooseSeries={Boolean(seriesPath) && !diagnostic}
        diagnostic={diagnostic ? { forceConversion, setForceConversion } : undefined} chooseVersion={chooseVersion} />}
      {error && <div className="player-state"><Message retry={() => { setError(''); setAttempt(current => current + 1); }}>{error}</Message>
        <button className="button secondary" onClick={changeOptions}>Cambiar opciones</button></div>}
      {!error && (stage === 'connecting' || stage === 'waiting') && <div className="player-state" role="status">
        <div className="loading-spinner" /><strong>{reconnecting ? 'Recuperando la conexión…' : stage === 'waiting' ? 'Preparando el punto de reproducción' : 'Preparando la reproducción'}</strong>
        {stage === 'waiting' && <button className="button glass compact" onClick={() => seek((video.current?.currentTime ?? 0) + offset.current)}>Volver al tramo disponible</button>}
      </div>}
      {started.current && ended && next && <div className="player-state"><Link className="button primary" to={next} onClick={event => leave(event, next)}><NovaIcon name="next" size={18} /> Siguiente episodio</Link></div>}
      {segment && segmentAction === 'button' && !ended && !error && stage === 'ready' && <button className="button primary skip-intro" onClick={() => seek(segment.end)}>
        <SkipForward size={18} /> {segmentKind === 'intro' ? 'Saltar intro' : segmentKind === 'recap' ? 'Saltar resumen' : 'Saltar créditos'}
      </button>}
      {startAt !== null && !error && stage !== 'connecting' && <div className={'player-controls' + (!visible && !paused ? ' controls-hidden' : '')}>
        <Timeline length={length} position={position} buffered={buffered} bufferStart={streamOffset} chapters={manifest.chapters} preview={manifest.preview} seek={seek} />
        <div className="control-row">
          <button className="icon-button" aria-label={paused ? 'Reproducir' : 'Pausar'} onClick={() => void togglePlay()}>
            <NovaIcon name={paused ? 'play' : 'pause'} size={24} /></button>
          <button className="icon-button rewind" aria-label={'Retroceder ' + rewind + ' segundos'} onClick={() => seek(position - rewind)}><RotateCcw size={18} /></button>
          <button className="icon-button rewind" aria-label={'Avanzar ' + forward + ' segundos'} onClick={() => seek(position + forward)}><RotateCw size={18} /></button>
          <button className="icon-button" aria-label={muted ? 'Activar sonido' : 'Silenciar'} onClick={() => { if (video.current) video.current.muted = !muted; }}>
            {muted || !volume ? <VolumeX size={20} /> : <Volume2 size={20} />}</button>
          <input className="volume" type="range" aria-label="Volumen" min={0} max={1} step={0.05} value={muted ? 0 : volume} onChange={event => amount(Number(event.target.value))} />
          <span className="player-time">{clock(position)} <i>/</i> {clock(length)}</span>
          <div className="player-spacer" />
          {!!manifest.chapters.length && <details className="chapter-menu" ref={chaptersMenu}>
            <summary className="icon-button" aria-label="Capítulos" title="Capítulos"><ListVideo size={19} /></summary>
            <div className="chapter-list">{manifest.chapters.map(chapter => <button key={chapter.start + '-' + chapter.title} type="button" onClick={() => {
              seek(chapter.start); if (chaptersMenu.current) chaptersMenu.current.open = false;
            }}><span>{chapter.title}</span><small>{clock(chapter.start)}</small></button>)}</div>
          </details>}
          <button className="icon-button" aria-label="Opciones de reproducción" title="Opciones de reproducción" onClick={changeOptions}><SlidersHorizontal size={18} /></button>
          <label className="player-select"><Gauge size={17} />
            <select aria-label="Velocidad" value={rate} onChange={event => { const value = Number(event.target.value); setRate(value); if (video.current) video.current.playbackRate = value; }}>
              {[0.5,0.75,1,1.25,1.5,1.75,2].map(value => <option key={value} value={value}>{value}×</option>)}</select></label>
          {!!qualities.length && <label className="player-select"><Monitor size={17} />
            <select aria-label="Calidad de vídeo" value={quality} onChange={event => setLevel(Number(event.target.value))}><option value={-1}>Auto</option>{qualities.map(value => <option value={value.index} key={value.index}>{value.label}</option>)}</select></label>}
          {audioOptions.length > 1 && <label className="player-select"><AudioLines size={17} />
            <select aria-label="Pista de audio" value={audio} onChange={event => selectAudio(Number(event.target.value))}>{audioOptions.map(value => <option value={value.index} key={value.index}>{value.label}</option>)}</select></label>}
          {!!manifest.subtitles.length && <label className="player-select"><Captions size={18} />
            <select aria-label="Subtítulos" value={subtitle} onChange={event => {
              const index = Number(event.target.value);
              setSubtitle(index);
              const selected = { ...options, subtitle: index };
              setOptions(selected);
              if (selected.rememberSeries) saveSeries(selected, 'subtitle');
              if (!manifest.generated && bitmap !== manifest.subtitles[index]?.bitmap) {
                playAfterJump.current = requestedPlay.current;
                setAttempt(current => current + 1);
              }
            }}><option value={-1}>Sin subtítulos</option>
              {manifest.subtitles.map((track, index) => <option value={index} key={track.src}>{track.label}</option>)}</select></label>}
          {next && <Link className="icon-button" title="Siguiente episodio" aria-label="Siguiente episodio" to={next} onClick={event => leave(event, next)}><NovaIcon name="next" size={21} /></Link>}
          <button className="icon-button" aria-label={full ? 'Salir de pantalla completa' : 'Pantalla completa'} onClick={() => void fullscreen()}>{full ? <Minimize size={20} /> : <Maximize size={20} />}</button>
        </div>
      </div>}
    </div>
    {diagnostic && <PlaybackDiagnostic video={video} requestedAt={diagnosticRun} statusPath={statusPath} mode={mode} output={output} />}
    {progressError && <div className="player-info"><Message retry={retry}>{progressError}</Message></div>}
    {next && preferences?.nextInfo !== false && <Link className="next-strip" to={next} onClick={event => leave(event, next)}><span><small>Siguiente episodio</small><strong>{item.next?.title}</strong></span><ChevronRight size={20} /></Link>}
  </div>;
}

export function Player({ accountId, preferences, preferencesLoading, canDiagnose }: { accountId: string; preferences?: UserPreferences; preferencesLoading: boolean; canDiagnose: boolean }) {
  const { id = '' } = useParams();
  const [query, setQuery] = useSearchParams();
  const version = query.get('version');
  const item = useResource<Detail>('/api/media/' + id);
  const playback = useResource<Playback>('/api/playback/' + id + (version ? '?version=' + encodeURIComponent(version) : ''));
  const diagnostic = canDiagnose && query.get('diagnostico') === '1';
  const seriesPath = item.data?.kind === 'episode' && item.data.parent ? '/api/me/series/' + item.data.parent.id + '/tracks' : undefined;
  const series = useResource<{ tracks: SeriesTracks | null }>(diagnostic ? null : seriesPath ?? null);
  const [checked, setChecked] = useState('');
  useEffect(() => {
    if (!playback.data || preferencesLoading || checked === id) return;
    setChecked(id);
    if (version || playback.data.versions.length < 2) return;
    const selected = automaticVersion(document.createElement('video'), playback.data, preferences);
    if (selected && selected !== playback.data.fileId) {
      const next = new URLSearchParams(query);
      next.set('version', selected);
      setQuery(next, { replace: true });
    }
  }, [id, playback.data, preferencesLoading, checked, version, query, setQuery, preferences]);
  const error = item.error || playback.error;
  const retry = () => { item.refresh(); playback.refresh(); };
  if (error) return <main className="player-error"><Link className="back-link" to={'/media/' + id}><ArrowLeft size={18} /> Volver a la ficha</Link><Message retry={retry}>{error}</Message></main>;
  if (!item.data || !playback.data || preferencesLoading || series.loading || checked !== id) return <main className="player-error"><Skeleton hero /></main>;
  return <main><MediaPlayer key={id + ':' + playback.data.fileId + ':' + diagnostic} diagnostic={diagnostic} seriesPath={seriesPath} series={series.data?.tracks ?? undefined} accountId={accountId} item={item.data} manifest={playback.data} intent={query.get('resume')}
    chooseVersion={file => { const next = new URLSearchParams(query); next.set('version', file); next.delete('auto'); setQuery(next, { replace: true }); }}
    preferences={preferences} autoplay={Boolean(!diagnostic && (preferences?.autoplay || nativePlayer()) && query.get('auto') === '1')} retry={() => location.reload()} /></main>;
}
