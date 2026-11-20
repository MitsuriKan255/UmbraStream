import { useEffect, useState, type RefObject } from 'react';
import type { HlsStatus } from '../../../../../packages/shared';
import { videoEngineLabel } from '../../lib/format';
import { useResource } from '../../lib/api';

type Metrics = {
  startup?: number; stalls: number; stalledMs: number; dropped?: number; frames?: number; resolution?: string;
};
const empty: Metrics = { stalls: 0, stalledMs: 0 };

export function PlaybackDiagnostic({ video, requestedAt, statusPath, mode, output }: {
  video: RefObject<HTMLVideoElement | null>; requestedAt?: number; statusPath?: string;
  mode?: 'direct' | 'hls'; output?: HlsStatus;
}) {
  const [metrics, setMetrics] = useState(empty);
  const [finished, setFinished] = useState(false);
  const status = useResource<HlsStatus>(finished ? null : statusPath ?? null, 1700);
  const [lastSpeed, setLastSpeed] = useState<number>();
  useEffect(() => { setLastSpeed(undefined); }, [requestedAt]);
  useEffect(() => {
    const speed = status.data?.speed ?? output?.speed;
    if (speed !== undefined) setLastSpeed(speed);
  }, [status.data?.speed, output?.speed]);
  useEffect(() => {
    const node = video.current;
    setMetrics(empty);
    setFinished(false);
    if (!node || requestedAt === undefined) return;
    const baseline = node.getVideoPlaybackQuality?.();
    let startup: number | undefined;
    let stalls = 0;
    let stalledMs = 0;
    let waitingAt: number | undefined;
    function stopWaiting() {
      if (waitingAt !== undefined) stalledMs += performance.now() - waitingAt;
      waitingAt = undefined;
    }
    function read() {
      const quality = node?.getVideoPlaybackQuality?.();
      setMetrics({ startup, stalls, stalledMs: stalledMs + (waitingAt === undefined ? 0 : performance.now() - waitingAt),
        dropped: quality ? quality.droppedVideoFrames - (quality.droppedVideoFrames >= (baseline?.droppedVideoFrames ?? 0) ? baseline?.droppedVideoFrames ?? 0 : 0) : undefined,
        frames: quality ? quality.totalVideoFrames - (quality.totalVideoFrames >= (baseline?.totalVideoFrames ?? 0) ? baseline?.totalVideoFrames ?? 0 : 0) : undefined,
        resolution: node?.videoWidth ? node.videoWidth + ' × ' + node.videoHeight : undefined });
    }
    function playing() { startup ??= performance.now() - requestedAt!; stopWaiting(); read(); }
    function waiting() {
      if (startup !== undefined && waitingAt === undefined && node && !node.paused && !node.seeking && !node.ended) {
        stalls++; waitingAt = performance.now(); read();
      }
    }
    function interruption() { stopWaiting(); read(); }
    function ended() { interruption(); window.clearInterval(timer); setFinished(true); }
    const listeners = { playing, waiting, pause: interruption, seeking: interruption, ended, error: interruption };
    for (const [name, handle] of Object.entries(listeners)) node.addEventListener(name, handle);
    const timer = window.setInterval(read, 950);
    return () => {
      window.clearInterval(timer);
      for (const [name, handle] of Object.entries(listeners)) node.removeEventListener(name, handle);
    };
  }, [video, requestedAt]);

  const seconds = (value?: number) => value === undefined ? '—' : (value / 1000).toLocaleString('es-ES', { maximumFractionDigits: 2 }) + ' s';
  const stream = status.data ?? output;
  const modeLabel = mode === 'direct' ? 'Directo' : stream?.remux ? 'Remux' : stream?.encoder ? videoEngineLabel(stream.encoder) : '—';
  const values = [
    ['Inicio', seconds(metrics.startup)], ['Cortes', String(metrics.stalls)], ['Tiempo en espera', seconds(metrics.stalledMs)],
    ['Fotogramas perdidos', metrics.dropped === undefined ? '—' : metrics.dropped + ' / ' + metrics.frames],
    ['Resolución real', metrics.resolution ?? '—'], ['Procesamiento', modeLabel],
    ['Velocidad de conversión', !stream?.remux && lastSpeed !== undefined ? lastSpeed.toLocaleString('es-ES') + '×' : '—']
  ];
  return <section className="diagnostic-panel" aria-label="Diagnóstico de reproducción">
    <h2>Diagnóstico de reproducción</h2>
    {requestedAt === undefined ? <p>Inicia la reproducción para medir el arranque y la estabilidad del vídeo.</p> : <dl>
      {values.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>}
  </section>;
}
