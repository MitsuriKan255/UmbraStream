import { AlertCircle, Aperture, AudioLines, Check, ChevronRight, Clapperboard, Film, Image, LibraryBig, TvMinimal } from 'lucide-react';
import { memo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { Library, LibraryKind, Media, MediaKind, ScanJob, User } from '../../../../packages/shared';
import { NovaIcon } from './NovaIcon';
import { followPointer, resetPointer } from '../lib/motion';
import { duration, jobLabels, mediaLabels } from '../lib/format';

export const kindIcons = { movie: Film, show: TvMinimal, music: AudioLines, photo: Image };
const mediaIcons = { movie: Film, extra: Film, show: TvMinimal, episode: Clapperboard, album: AudioLines, track: AudioLines, gallery: Image, photo: Image };

export function Brand() {
  return <span className="brand"><img src="/umbra.svg" alt="" width="34" height="34" /><strong>Umbra<span>Stream</span></strong></span>;
}

export function AccountAvatar({ account, avatar, large = false }: { account: User; avatar?: string | null; large?: boolean }) {
  return <span className={'avatar' + (large ? ' account-avatar' : '')} aria-hidden="true">
    {avatar ? <img src={avatar} alt="" /> : account.name.slice(0, 1).toUpperCase()}
  </span>;
}

export function Message({ children, retry }: { children: ReactNode; retry?: () => void }) {
  return <div className="error-message" role="alert"><AlertCircle size={18} /><span>{children}</span>
    {retry && <button className="button secondary compact" onClick={retry}>Reintentar</button>}</div>;
}

export function Empty({ icon = Aperture, title, children, action }: { icon?: typeof Aperture; title: string; children?: ReactNode; action?: ReactNode }) {
  const Icon = icon;
  return <div className="empty"><span className="empty-icon"><Icon size={26} strokeWidth={1.5} /></span>
    <h2>{title}</h2>{children && <p>{children}</p>}{action}</div>;
}

export function Skeleton({ hero = false }: { hero?: boolean }) {
  return <div className="skeleton-shell" aria-busy="true" aria-label="Cargando contenido" role="status">
    {hero && <div className="skeleton hero-skeleton" />}
    <div className="skeleton skeleton-title" />
    <div className="card-grid">{Array.from({ length: 5 }, (_, index) => <div key={index} className="skeleton card-skeleton" />)}</div>
  </div>;
}

export function Section({ id, title, to, children }: { id: string; title: string; to?: string; children: ReactNode }) {
  return <section className="section" aria-labelledby={id}>
    <div className="section-heading"><h2 id={id}>{title}</h2>
      {to && <Link className="section-link" to={to}>Ver todo <ChevronRight size={15} /></Link>}</div>
    {children}
  </section>;
}

export function Art({ src, fallback, kind, alt = '', className = '', eager = false }: {
  src?: string | null; fallback?: string | null; kind: MediaKind; alt?: string; className?: string; eager?: boolean;
}) {
  const [failed, setFailed] = useState<string>();
  const [fallbackFailed, setFallbackFailed] = useState<string>();
  const chosen = src && src !== failed ? src : fallback !== fallbackFailed ? fallback : null;
  const [loaded, setLoaded] = useState<string>();
  const Symbol = mediaIcons[kind] ?? Film;
  return <span className={'art ' + className + ' ' + kind + (chosen && loaded === chosen ? ' loaded' : '')}>
    <span className="art-placeholder" aria-hidden="true"><Symbol size={34} strokeWidth={1.2} /></span>
    {chosen && <img key={chosen} loading={eager ? 'eager' : 'lazy'} decoding={eager ? 'auto' : 'async'} src={chosen} alt={alt}
      onLoad={() => setLoaded(chosen)} onError={() => chosen === src ? setFailed(chosen) : setFallbackFailed(chosen)} />}
  </span>;
}

export const Poster = memo(function Poster({ item, resume = false, upcoming = false, landscape = false, catalogPath, catalogIndex }: {
  item: Media; resume?: boolean; upcoming?: boolean; landscape?: boolean; catalogPath?: string; catalogIndex?: number;
}) {
  const wide = resume || upcoming || landscape;
  const progress = item.activity && (item.duration || item.activity.duration)
    ? Math.min(100, Math.max(0, item.activity.position / (item.duration || item.activity.duration) * 100)) : 0;
  const episode = item.kind === 'episode' && item.season !== null ? 'T' + item.season + ' E' + (item.episode ?? '—') : null;
  const remaining = resume && item.duration && item.activity?.position
    ? duration(Math.max(60, item.duration - item.activity.position)) + ' restantes' : null;
  const title = resume || upcoming ? item.parentTitle || item.title : item.title;
  const subtitle = wide && item.parentTitle
    ? [title !== item.title ? item.title : item.parentTitle, remaining].filter(Boolean).join(' · ')
    : [episode ?? mediaLabels[item.kind], remaining || item.artist || item.year].filter(Boolean).join(' · ');
  return <Link to={resume || upcoming ? '/reproducir/' + item.id + '?resume=1' : '/media/' + item.id}
    state={catalogPath ? { catalogPath } : undefined} data-catalog-index={catalogIndex}
    className={'poster ' + (wide ? 'wide' : '')} onPointerMove={followPointer} onPointerLeave={resetPointer}>
    <div className="poster-image">
      <Art src={wide && item.kind !== 'track' ? item.backdrop ?? '/api/playback/' + item.id + '/art/still' : item.artwork} kind={item.kind} />
      {wide && episode && <span className="poster-episode-chip">{episode}</span>}
      {item.activity?.watched && <span className="watched-marker" aria-label="Visto"><Check size={14} /></span>}
      {(resume || upcoming || item.kind !== 'show') && <span className="poster-play" aria-hidden="true"><NovaIcon name={resume || upcoming ? 'play' : 'arrow'} size={22} /></span>}
      {wide && <span className="poster-caption"><strong>{title}</strong><small>{subtitle}</small></span>}
      {progress > 0 && !item.activity?.watched && <span className="poster-progress"><i style={{ width: progress + '%' }} /></span>}
    </div>
    {!wide && <span className="poster-caption"><strong>{title}</strong><small>{subtitle}</small></span>}
  </Link>;
});

export function JobChip({ job }: { job?: ScanJob }) {
  return <span className={'status-chip ' + (job?.status ?? '')}><i />{
    job?.cancelRequested && job.status === 'running' ? 'Cancelando' : job ? jobLabels[job.status] : 'Sin escaneo'}</span>;
}

export function LibraryIcon({ kind, size = 20 }: { kind: LibraryKind; size?: number }) {
  const Icon = kindIcons[kind];
  return <Icon size={size} />;
}
