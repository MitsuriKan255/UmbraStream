import { ArrowRight, Check, X, ChevronLeft, ChevronRight, LibraryBig, Plus, Settings2, Star } from 'lucide-react';
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { defaultHomeOrder, type HomeData, type HomePlaybackItem, type HomeRecentItem, type HomeSection, type Library, type Media, type User, type UserPreferences } from '../../../../../packages/shared';
import { Art, Empty, LibraryIcon, Message, Skeleton } from '../../components/ui';
import { NovaIcon } from '../../components/NovaIcon';
import { followPointer, reducedMotion, resetPointer } from '../../lib/motion';
import { api, errorText, useResource } from '../../lib/api';
import { duration, libraryLabels, mediaLabels } from '../../lib/format';

function FeaturedSlide({ item, backdrops }: { item: Media; backdrops: boolean }) {
  const [logoReady, setLogoReady] = useState(false);
  const [logoFailed, setLogoFailed] = useState(false);
  const still = '/api/playback/' + item.id + '/art/still';
  const cover = item.backdrop ?? item.thumb;
  return <>
    {backdrops && <Art className="hero-art" src={cover ?? still} fallback={cover ? still : undefined} kind={item.kind} eager />}
    <div className="hero-wash" aria-hidden="true" />
    <div className="hero-copy">
      <div className="editorial-overline"><NovaIcon name="cinema" size={15} />Recomendaciones</div>
      <h1>{!logoReady && item.title}{item.logo && !logoFailed && <img className={'featured-title-logo' + (!logoReady ? ' logo-pending' : '')}
        src={item.logo} alt={logoReady ? item.title : ''} onLoad={() => setLogoReady(true)} onError={() => { setLogoReady(false); setLogoFailed(true); }} />}</h1>
      <div className="hero-meta">
        <span>{mediaLabels[item.kind]}</span>
        {item.year && <span>{item.year}</span>}
        {item.rating !== null && <span className="rating"><Star size={14} fill="currentColor" /> {item.rating.toFixed(1)}</span>}
        {!!item.genres.length && <span>{item.genres.slice(0, 2).join(' · ')}</span>}
        {item.playable && item.duration ? <span>{duration(item.duration)}</span> : null}
      </div>
      {item.overview && <p>{item.overview}</p>}
      <div className="hero-buttons">
        <Link className="button primary" to={item.playable ? '/reproducir/' + item.id + '?resume=1' : '/media/' + item.id}>
          <NovaIcon name={item.playable || item.kind === 'show' ? 'play' : 'collection'} size={19} />
          {item.playable ? item.activity && !item.activity.watched && item.activity.position > 3 ? 'Continuar viendo' : 'Reproducir'
            : item.kind === 'show' ? 'Ver episodios' : 'Abrir colección'}
        </Link>
        {item.playable && <Link className="button glass" to={'/media/' + item.id}>Ver ficha <NovaIcon name="arrow" size={17} /></Link>}
      </div>
    </div>
  </>;
}

function Featured({ items, active, change, dismiss, backdrops }: {
  items: Media[]; active: Media; change: (value: string) => void; dismiss: (item: Media) => void; backdrops: boolean;
}) {
  const index = items.findIndex(item => item.id === active.id);
  function move(direction: number) {
    change(items[(index + items.length + direction) % items.length].id);
  }
  return <section className="feature-hero editorial-hero" aria-label="Recomendaciones destacadas"
    onPointerMove={followPointer} onPointerLeave={resetPointer}>
    <FeaturedSlide key={active.id} item={active} backdrops={backdrops} />
    <button type="button" className="icon-button hero-dismiss" aria-label={'Descartar recomendación de ' + active.title}
      title="Descartar recomendación" onClick={() => dismiss(active)}><X size={19} /></button>
    {items.length > 1 && <div className="hero-nav" role="group" aria-label="Cambiar recomendación" onKeyDown={event => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      move(event.key === 'ArrowLeft' ? -1 : 1);
    }}>
      <button type="button" className="icon-button" aria-label="Recomendación anterior" onClick={() => move(-1)}><ChevronLeft size={19} /></button>
      <div className="hero-positions">
        {items.map(item => <button key={item.id} type="button" className="hero-position" aria-label={'Mostrar ' + item.title}
          aria-current={item.id === active.id ? 'true' : undefined} title={item.title} onClick={() => change(item.id)}><span /></button>)}
      </div>
      <button type="button" className="icon-button" aria-label="Recomendación siguiente" onClick={() => move(1)}><ChevronRight size={19} /></button>
      <span className="sr-only" aria-live="polite">{active.title} · {index + 1} de {items.length}</span>
    </div>}
  </section>;
}

const libraryArt = { movie: 'movie', show: 'show', music: 'album', photo: 'gallery' } as const;
type Layout = 'libraries' | 'wide' | 'posters' | 'square';

function Libraries({ libraries, canManage }: { libraries: Library[]; canManage: boolean }) {
  return <Shelf id="library-heading" title="Bibliotecas" layout="libraries" count={libraries.length} tools={<>
    <Link to="/cuenta/inicio" className="icon-button" aria-label="Personalizar Inicio" title="Personalizar Inicio"><Settings2 size={17} /></Link>
    {canManage && <Link to="/admin/bibliotecas" className="icon-button" aria-label="Gestionar bibliotecas" title="Gestionar bibliotecas"><LibraryBig size={17} /></Link>}
  </>}>
    {libraries.map(library => <Link className="collection-card" to={'/biblioteca/' + library.id} key={library.id}>
      <Art src={library.cover} kind={libraryArt[library.kind]} />
      <span className="collection-label"><span className="collection-icon"><LibraryIcon kind={library.kind} size={17} /></span>
        <span><strong>{library.name}</strong><small>{libraryLabels[library.kind]} · {library._count?.items ?? 0}</small></span></span>
    </Link>)}
  </Shelf>;
}

function Shelf({ id, title, children, count, layout = 'wide', more, tools }: {
  id: string; title: string; children: ReactNode; count: number; layout?: Layout; more?: string; tools?: ReactNode;
}) {
  const rail = useRef<HTMLDivElement>(null);
  const [range, setRange] = useState({ left: false, right: false });
  function measure() {
    const node = rail.current;
    if (!node) return;
    const left = node.scrollLeft > 4;
    const right = node.scrollLeft + node.clientWidth < node.scrollWidth - 4;
    setRange(current => current.left === left && current.right === right ? current : { left, right });
  }
  useEffect(() => {
    const node = rail.current;
    if (!node) return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    measure();
    return () => observer.disconnect();
  }, [count, layout]);
  useEffect(() => {
    const node = rail.current;
    if (!node || reducedMotion()) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      node.dataset.revealed = 'true';
      observer.disconnect();
    }, { threshold: .16 });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    // Con el ratón, la fila se arrastra de lado como en Jellyfin; el trackpad y las pantallas táctiles ya se desplazan solos.
    const node = rail.current;
    if (!node) return;
    let start: { x: number; left: number; id: number } | undefined;
    let dragged = false;
    const down = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse' || event.button !== 0) return;
      start = { x: event.clientX, left: node.scrollLeft, id: event.pointerId };
      dragged = false;
    };
    const move = (event: PointerEvent) => {
      if (!start || event.pointerId !== start.id) return;
      const distance = event.clientX - start.x;
      if (!dragged && Math.abs(distance) < 6) return;
      if (!dragged) {
        dragged = true;
        node.setPointerCapture(event.pointerId);
        node.classList.add('dragging');
      }
      node.scrollLeft = start.left - distance;
    };
    const up = (event: PointerEvent) => {
      if (!start || event.pointerId !== start.id) return;
      start = undefined;
      if (!dragged) return;
      node.classList.remove('dragging');
      if (node.hasPointerCapture(event.pointerId)) node.releasePointerCapture(event.pointerId);
    };
    // Al soltar tras arrastrar no se abre la tarjeta que quedó bajo el ratón.
    const click = (event: MouseEvent) => {
      if (!dragged) return;
      dragged = false;
      event.preventDefault();
      event.stopPropagation();
    };
    const dragStart = (event: DragEvent) => event.preventDefault();
    node.addEventListener('pointerdown', down);
    node.addEventListener('pointermove', move);
    node.addEventListener('pointerup', up);
    node.addEventListener('pointercancel', up);
    node.addEventListener('click', click, true);
    node.addEventListener('dragstart', dragStart);
    return () => {
      node.removeEventListener('pointerdown', down);
      node.removeEventListener('pointermove', move);
      node.removeEventListener('pointerup', up);
      node.removeEventListener('pointercancel', up);
      node.removeEventListener('click', click, true);
      node.removeEventListener('dragstart', dragStart);
    };
  }, []);
  function page(direction: number) { rail.current?.scrollBy({ left: direction * (rail.current.clientWidth * .83), behavior: reducedMotion() ? 'instant' : 'smooth' }); }
  return <section className="home-shelf section" aria-labelledby={id}>
    <div className="section-heading">
      <h2 id={id}>{title}</h2>
      {(more || tools || range.left || range.right) && <div className="shelf-actions">
        {more && <Link className="section-link" to={more}>Ver todo <ArrowRight size={15} /></Link>}
        {tools}
        {(range.left || range.right) && <>
          <button type="button" className="icon-button shelf-arrow" aria-label={'Anterior en ' + title} disabled={!range.left} onClick={() => page(-1)}><ChevronLeft size={22} /></button>
          <button type="button" className="icon-button shelf-arrow" aria-label={'Avanzar en ' + title} disabled={!range.right} onClick={() => page(1)}><ChevronRight size={22} /></button>
        </>}
      </div>}
    </div>
    <div className={'shelf-rail ' + layout} ref={rail} onScroll={measure}>{children}</div>
  </section>;
}

function HomeCard({ item, playback = false, layout }: { item: Media | HomePlaybackItem | HomeRecentItem; playback?: boolean; layout: Layout }) {
  const episode = item.kind === 'episode' && item.season !== null && item.episode !== null ? 'T' + item.season + ' E' + item.episode : null;
  const title = playback && item.kind === 'episode' ? item.parentTitle || item.title : item.title;
  const position = item.activity?.position ?? 0;
  const length = item.duration || item.activity?.duration || 0;
  const progress = length > 0 && !item.activity?.watched ? Math.min(100, 100 * position / length) : 0;
  const remaining = playback && progress > 0 && length > position ? duration(length - position) : null;
  const subtitle = item.kind === 'episode' ? [episode, title !== item.title ? item.title : item.parentTitle].filter(Boolean).join(' · ')
    : item.kind === 'track' ? [item.artist, item.parentTitle].filter(Boolean).join(' · ') || mediaLabels.track
      : item.artist || item.year || mediaLabels[item.kind];
  const wide = layout === 'wide';
  const primary = wide ? ('wideArtwork' in item ? item.wideArtwork : item.thumb ?? item.backdrop) : null;
  const fallback = wide && item.kind !== 'episode' ? '/api/playback/' + item.id + '/art/still' : item.artwork;
  const unwatched = 'unplayedEpisodes' in item ? item.unplayedEpisodes : null;
  const watched = item.activity?.watched;
  return <Link to={playback ? '/reproducir/' + item.id + '?resume=1' : '/media/' + item.id}
    className={'poster home-card home-card-' + layout} onPointerMove={followPointer} onPointerLeave={resetPointer}>
    <div className="poster-image">
      <Art src={primary ?? fallback} fallback={primary ? fallback : undefined} kind={item.kind} />
      {unwatched !== null && unwatched > 0 && <span className="home-episode-count"
        aria-label={unwatched + (unwatched === 1 ? ' episodio sin ver' : ' episodios sin ver')}>{unwatched}</span>}
      {watched && !(unwatched !== null && unwatched > 0) && <span className="watched-marker" aria-label="Visto"><Check size={14} /></span>}
      {playback && <span className="poster-play" aria-hidden="true"><NovaIcon name="play" size={22} /></span>}
      {playback && progress > 0 && <span className="poster-progress" role="progressbar"
        aria-label="Progreso de reproducción" aria-valuenow={Math.round(progress)} aria-valuetext={remaining ? remaining + ' restantes' : undefined}><i style={{ width: progress + '%' }} /></span>}
    </div>
    <span className="poster-caption">
      <strong title={title}>{title}</strong>
      <small title={String(subtitle)}>{subtitle}</small>
    </span>
  </Link>;
}

export function Home({ account, preferences }: { account: User; preferences?: UserPreferences }) {
  const { data, loading, error, refresh } = useResource<HomeData>('/api/home', 10000);
  const [selected, setSelected] = useState<string>();
  const [dismissalError, setDismissalError] = useState('');
  const [hidden, setHidden] = useState<string[]>([]);
  const [dismissed, setDismissed] = useState<string[]>([]);
  if (loading && !data) return <Skeleton hero />;
  if (!data) return <Message retry={refresh}>{error}</Message>;
  const video = (item: Media) => item.kind === 'movie' || item.kind === 'show';
  const candidates = [...data.recommended, ...data.recent.filter(video), ...data.recent.filter(item => !video(item))];
  const featured = [...new Map(candidates.filter(item => !dismissed.includes(item.id)).map(item => [item.id, item])).values()].slice(0, 5);
  const hero = preferences?.featured !== false ? featured.find(item => item.id === selected) ?? featured[0] : undefined;
  const recommendations = data.recommended.filter(item => item.id !== hero?.id && !dismissed.includes(item.id));
  const librariesById = new Map(data.libraries.map(library => [library.id, library]));
  const listening = data.listening ?? [];
  const recentByLibrary = data.recentByLibrary ?? data.libraries.map(library => ({
    libraryId: library.id, items: data.recent.filter(item => item.libraryId === library.id)
  }));
  async function dismiss(item: Media) {
    setDismissalError('');
    setDismissed(known => [...known, item.id]);
    try { await api('/api/me/home/dismiss/' + item.id, { method: 'PUT' }); refresh(); }
    catch (error) {
      setDismissed(known => known.filter(id => id !== item.id));
      setDismissalError(errorText(error));
    }
  }
  async function hide(item: Media) {
    setDismissalError('');
    try {
      await api('/api/me/home/hidden/' + item.id, { method: 'PUT' });
      setHidden(current => [...current, item.parentId ?? item.id]);
      refresh();
    } catch (error) { setDismissalError(errorText(error)); }
  }
  const remaining = data.resume.filter(item => !hidden.includes(item.parentId ?? item.id));
  const latest = recentByLibrary.flatMap(({ libraryId, items }) => {
    const library = librariesById.get(libraryId);
    if (!library || !items.length) return [];
    const layout = library.kind === 'music' ? 'square' : library.kind === 'photo' ? 'wide' : 'posters';
    return [<Shelf key={libraryId} id={'recent-' + libraryId} title={'Añadido recientemente en ' + library.name} layout={layout}
      count={items.length} more={'/biblioteca/' + libraryId}>
      {items.map(item => <HomeCard key={item.id} item={item} layout={layout} />)}
    </Shelf>];
  });
  const shelves: Record<HomeSection, ReactNode> = {
    libraries: data.libraries.length ? <Libraries libraries={data.libraries} canManage={account.role === 'admin'} /> : null,
    resume: remaining.length ? <Shelf id="continue-heading" title="Continuar viendo" count={remaining.length} more="/coleccion/historial">
      {remaining.map(item => <div className="dismissible-card" key={item.id}>
        <HomeCard item={item} playback layout="wide" />
        <button type="button" className="icon-button dismiss-home-card" aria-label={'Quitar ' + (item.parentTitle ?? item.title) + ' de Continuar viendo'}
          onClick={() => void hide(item)}><X size={16} /></button>
      </div>)}
    </Shelf> : null,
    listening: listening.length ? <Shelf id="listening-heading" title="Continuar escuchando" layout="square" count={listening.length}>
      {listening.map(item => <HomeCard key={item.id} item={item} playback layout="square" />)}
    </Shelf> : null,
    nextUp: data.nextUp.length ? <Shelf id="next-heading" title="A continuación" count={data.nextUp.length}>
      {data.nextUp.map(item => <HomeCard key={item.id} item={item} playback layout="wide" />)}
    </Shelf> : null,
    recent: latest.length ? latest : null,
    recentEpisodes: data.recentEpisodes.length ? <Shelf id="new-episodes-heading" title="Episodios recientes" count={data.recentEpisodes.length}>
      {data.recentEpisodes.map(item => <HomeCard key={item.id} item={item} layout="wide" />)}
    </Shelf> : null,
    recommended: recommendations.length ? <Shelf id="rec-heading" title="Recomendaciones" layout="posters" count={recommendations.length}>
      {recommendations.map(item => <HomeCard key={item.id} item={item} layout="posters" />)}
    </Shelf> : null
  };
  const order = preferences?.homeSections ?? defaultHomeOrder;
  const pinned = data.pinned.filter(row => row.items.length).map(row =>
    <Shelf key={row.id} id={'pinned-' + row.id} title={row.name} layout="posters" count={row.items.length}>
      {row.items.map(item => <HomeCard key={item.id} item={item} layout="posters" />)}
    </Shelf>);
  return <div className="home studio-home page-stack">
    {(error || dismissalError) && <Message retry={refresh}>{error || dismissalError}</Message>}
    {hero && <Featured items={featured} active={hero} change={setSelected} dismiss={item => void dismiss(item)} backdrops={preferences?.backdrops !== false} />}
    {!data.libraries.length && <section className="feature-hero welcome-hero">
      <div className="welcome-art" aria-hidden="true"><img src="/umbra.svg" alt="" /><i /><i /><i /></div>
      <div className="hero-copy"><h1>Hola, {account.name.split(' ')[0]}.</h1>
        <p>{account.role === 'admin' ? 'Añade una biblioteca para ver aquí tu colección.' : 'Las bibliotecas disponibles aparecerán aquí.'}</p>
        {account.role === 'admin' && <Link className="button primary" to="/admin/bibliotecas?crear=1"><Plus size={17} /> Crear biblioteca</Link>}
      </div>
    </section>}
    {order.map(key => <Fragment key={key}>{shelves[key]}</Fragment>)}
    {pinned}
    {data.libraries.length > 0 && !hero && !pinned.length && !order.some(key => shelves[key]) &&
      <Empty icon={LibraryBig} title="No hay secciones con contenido" action={<Link className="button secondary" to="/cuenta/inicio">Personalizar Inicio</Link>} />}
  </div>;
}
