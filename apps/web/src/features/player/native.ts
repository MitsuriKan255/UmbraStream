import type { Detail, Playback } from '../../../../../packages/shared';

// Puente con el reproductor nativo (mpv) de UmbraStream Player para Mac y Windows.
// La app inyecta window.novaNative en las páginas del servidor; en un navegador normal no existe y se usa el reproductor web.

export type NativeTrack = { label: string; language?: string; index?: number; embedded?: number; url?: string };

export type NativePlay = {
  id: string; url: string; title: string; subtitle?: string; start: number; duration: number | null;
  audio: NativeTrack[]; selectedAudio: number | null; subtitles: NativeTrack[]; selectedSubtitle: number;
  next: { title: string } | null;
};

export type NativeEvent =
  | { type: 'progress' | 'ended' | 'next' | 'closed'; id: string; position: number; duration: number; paused: boolean }
  | { type: 'error'; id: string; position: number; message: string }
  | { type: 'tracks'; id: string; audio: number | null; subtitle: number }
  | { type: 'info'; id: string; hwdec: string; codec: string };

export type NativeBridge = { version: number; engine: string; platform: 'Mac' | 'Windows'; play: (request: NativePlay) => void; stop: (keep?: boolean) => void };

declare global {
  // UmbraStream Player (Mac y Windows) también expone acciones de la app, como volver a la pantalla de conexión sin cerrar la sesión.
  interface Window { novaNative?: NativeBridge; novaApp?: { changeServer: () => void } }
}

export function nativePlayer(): NativeBridge | undefined {
  const bridge = typeof window === 'undefined' ? undefined : window.novaNative;
  return bridge && bridge.version >= 1 && typeof bridge.play === 'function' ? bridge : undefined;
}

const absolute = (path: string) => new URL(path, location.href).href;

/** Pide al reproductor nativo el archivo original: mpv decodifica todos los códecs y pistas sin convertir nada en el servidor. */
export function nativeRequest(item: Detail, manifest: Playback, start: number, audio: number, subtitle: number): NativePlay {
  return {
    id: item.id, url: absolute(manifest.direct), title: item.title, start, duration: manifest.duration,
    subtitle: item.parent ? item.parent.title + (item.episode !== null ? ' · T' + item.season + ' E' + item.episode : '') : undefined,
    audio: manifest.audio.map(track => ({ label: track.label, language: track.language, index: track.index })),
    selectedAudio: audio >= 0 ? audio : null,
    subtitles: manifest.subtitles.map(track => {
      const embedded = /\/subtitles\/i(\d+)\?/.exec(track.src);
      return embedded ? { label: track.label, language: track.language, embedded: Number(embedded[1]) }
        : { label: track.label, language: track.language, url: absolute(track.styled ?? track.src) };
    }),
    selectedSubtitle: subtitle,
    next: item.next ? { title: item.next.title } : null
  };
}
