import type { LibraryKind, MediaKind, ScanJob } from '../../../../packages/shared';
import type { VideoEngineLabel } from '../../../../packages/shared';

export function videoEngineLabel(encoder?: string | null): VideoEngineLabel {
  if (encoder?.endsWith('_videotoolbox')) return 'VideoToolbox';
  if (encoder?.endsWith('_qsv')) return 'Intel Quick Sync';
  if (encoder?.endsWith('_amf')) return 'AMD AMF';
  return 'CPU';
}

export const libraryLabels: Record<LibraryKind, string> = { movie: 'Películas', show: 'Series', music: 'Música', photo: 'Fotos' };
export const mediaLabels: Record<MediaKind, string> = { movie: 'Película', show: 'Serie', episode: 'Episodio', extra: 'Extra',
  album: 'Álbum', track: 'Pista', gallery: 'Galería', photo: 'Foto' };
export const jobLabels: Record<ScanJob['status'], string> = { queued: 'Pendiente', running: 'En curso', completed: 'Completado',
  completed_with_errors: 'Con incidencias', failed: 'Error', cancelled: 'Cancelado' };
export function clock(seconds: number) {
  const time = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(time / 60);
  const part = (value: number) => String(value).padStart(2, '0');
  return minutes < 60 ? minutes + ':' + part(time % 60) : Math.floor(minutes / 60) + ':' + part(minutes % 60) + ':' + part(time % 60);
}
export function duration(seconds: number | null) {
  if (!seconds) return '';
  const minutes = Math.max(1, Math.round(seconds / 60));
  return minutes >= 60 ? Math.floor(minutes / 60) + ' h ' + minutes % 60 + ' min' : minutes + ' min';
}
export function date(value: string | null) {
  if (!value) return '—';
  const time = new Date(value);
  return Number.isNaN(time.valueOf()) ? '—' : new Intl.DateTimeFormat('es-ES', { dateStyle: 'medium' }).format(time);
}
export function bytes(value: number | null) {
  if (value === null) return 'No disponible';
  if (!value) return '0 B';
  const unit = Math.min(4, Math.floor(Math.log(value) / Math.log(1024)));
  return new Intl.NumberFormat('es-ES', { maximumFractionDigits: 1 }).format(value / (1024 ** unit)) + ' ' + ['B','KB','MB','GB','TB'][unit];
}
