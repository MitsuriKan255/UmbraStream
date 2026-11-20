import { MaintenanceActions } from '../maintenance/MediaWork';
import { Bell } from 'lucide-react';
import { NovaIcon } from '../../components/NovaIcon';
import { ArrowLeft, Bookmark, Check, ChevronLeft, ChevronRight, Heart, Images, Pencil, ScanLine, Star } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import type { Activity, Detail, Media, User } from '../../../../../packages/shared';
import { Art, Message, Poster, Section, Skeleton } from '../../components/ui';
import { api, errorText, useResource } from '../../lib/api';
import { bytes, clock, date, duration, mediaLabels } from '../../lib/format';
import { sourceLabel } from '../player/options';
import { Identify } from './Identify';
import { ArtworkEditor } from './ArtworkEditor';

const portion = 100;

function RelatedTitles({ id }: { id: string }) {
  const { data } = useResource<Media[]>('/api/media/' + id + '/related');
  return data?.length ? <Section id="related-title" title="Más como esto">
    <div className="related-titles">{data.map(item => <Poster key={item.id} item={item} />)}</div>
  </Section> : null;
}

function ArtworkGallery({ item }: { item: Media }) {
  const artwork = [
    { label: 'Portada', url: item.artwork, kind: 'poster' }, { label: 'Logotipo', url: item.logo, kind: 'logo' },
    { label: 'Fondo', url: item.backdrop, kind: 'backdrop' }, { label: 'Miniatura', url: item.thumb, kind: 'thumb' },
    { label: 'Banner', url: item.banner, kind: 'banner' }
  ];
  const [open, setOpen] = useState(false);
  return <details className="panel detail-artwork" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary><Images size={19} /> Imágenes <span>{artwork.filter(image => image.url).length}</span></summary>
    {open && <div className="detail-artwork-grid">{artwork.map(({ label, url, kind }) => url && <a className={'gallery-image gallery-' + kind} href={url} key={kind} target="_blank" rel="noreferrer">
      <Art kind={item.kind} src={url} /><span>{label}</span>
    </a>)}</div>}
  </details>;
}

function Versions({ item, admin, refresh }: { item: Detail; admin: boolean; refresh: () => void }) {
  const [selected, setSelected] = useState<string>();
  const [detached, setDetached] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function separate(fileId: string) {
    setBusy(true);
    setError('');
    try {
      const result = await api<{ id: string }>('/api/media/' + item.id + '/versions/' + fileId + '/separate', { method: 'POST' });
      setDetached(result.id);
      setSelected(undefined);
      refresh();
    } catch (error) { setError(errorText(error)); }
    finally { setBusy(false); }
  }
  if (item.versions.length < 2 && !detached) return null;
  return <Section id="versions-title" title="Versiones disponibles">
    <div className="panel version-list">{item.versions.map(version => <div className="version-row" key={version.id}>
      <div><strong>{version.name}</strong><small>{[sourceLabel(version.video, version.height, version.range), bytes(version.size), version.path].filter(Boolean).join(' · ')}</small></div>
      <Link className="button secondary" to={'/reproducir/' + item.id + '?resume=1&version=' + version.id}>Elegir versión</Link>
      {admin && item.versions.length > 1 && (selected === version.id ? <div className="button-row version-confirm">
        <small>Se creará una ficha para este archivo en la misma biblioteca.</small>
        <button className="button secondary" disabled={busy} onClick={() => void separate(version.id)}>Confirmar separación</button>
        <button className="button plain" disabled={busy} onClick={() => setSelected(undefined)}>Cancelar</button>
      </div> : <button className="button plain" disabled={busy} onClick={() => setSelected(version.id)}>Separar de la ficha</button>)}
    </div>)}
    {error && <Message>{error}</Message>}
    {detached && <Link className="section-link" to={'/media/' + detached}>Abrir la ficha separada</Link>}
    </div>
  </Section>;
}

function Episode({ item }: { item: Media }) {
  const info = sourceLabel(item.video, item.height, item.range);
  const progress = item.activity && (item.duration || item.activity.duration)
    ? item.activity.position / (item.duration || item.activity.duration) : 0;
  return <div className="episode-row">
    <Link className="episode-image" to={'/media/' + item.id} tabIndex={-1} aria-hidden="true">
      <Art kind={item.kind} src={item.artwork} />
      {!!progress && !item.activity?.watched && <span className="poster-progress"><i style={{ width: Math.min(100, progress * 100) + '%' }} /></span>}
    </Link>
    <div className="episode-copy"><Link to={'/media/' + item.id}>{item.episode !== null ? item.episode + '. ' : item.track !== null ? item.track + '. ' : ''}{item.title}</Link>
      <small>{[duration(item.duration), item.activity?.watched ? 'Visto' : progress > 0 && item.activity ? 'En ' + clock(item.activity.position) : '', item.kind === 'photo' ? date(item.date) : item.artist].filter(Boolean).join(' · ')}</small>
      {info && <span className="episode-spec">{info}</span>}
      {item.overview && <p>{item.overview}</p>}</div>
    {item.playable && <Link className="icon-button episode-play" aria-label={'Reproducir ' + item.title} to={'/reproducir/' + item.id + '?resume=1'}><NovaIcon name="play" size={23} /></Link>}
  </div>;
}

function EditDetails({ item, close, refresh }: { item: Detail; close: () => void; refresh: () => void }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function save(body: object) {
    setBusy(true);
    setError('');
    try {
      await api('/api/media/' + item.id, { method: 'PATCH', body });
      refresh();
      close();
    } catch (error) { setError(errorText(error)); }
    finally { setBusy(false); }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void save({ title: form.get('title'), overview: form.get('overview'),
      year: form.get('year') ? Number(form.get('year')) : null,
      rating: form.get('rating') ? Number(form.get('rating')) : null,
      genres: String(form.get('genres')).split(',').map(genre => genre.trim()).filter(Boolean) });
  }
  return <section className="panel metadata-edit">
    <header><h2>Editar metadatos</h2><p>Los cambios se conservan en futuros escaneos.</p></header>
    <form className="form-stack" onSubmit={submit}>
      <label>Título<input name="title" required maxLength={240} defaultValue={item.title} /></label>
      <label>Sinopsis<textarea name="overview" rows={4} maxLength={12000} defaultValue={item.overview ?? ''} /></label>
      <div className="form-columns"><label>Año<input name="year" type="number" min={1800} max={3000} defaultValue={item.year ?? ''} /></label>
        <label>Puntuación<input name="rating" type="number" min={0} max={10} step="any" defaultValue={item.rating ?? ''} /></label></div>
      <label>Géneros<input name="genres" defaultValue={item.genres.join(', ')} placeholder="Separados por comas" /></label>
      {error && <Message>{error}</Message>}
      <div className="button-row"><button className="button primary" disabled={busy}>Guardar cambios</button>
        <button type="button" className="button secondary" onClick={close}>Cerrar</button>
        <button type="button" className="button plain" onClick={() => void save({ reset: true })} disabled={busy}>Restaurar metadatos del escaneo</button></div>
    </form>
  </section>;
}

export function Details({ account, backdrops = true }: { account: User; backdrops?: boolean }) {
  const { id } = useParams();
  const location = useLocation();
  const [offset, setOffset] = useState(0);
  const [season, setSeason] = useState<number>();
  const { data, loading, error, refresh } = useResource<Detail>('/api/media/' + id + '?offset=' + offset + '&limit=' + portion + '&season=' + (season ?? 'auto'));
  const follow = useResource<{ following: boolean }>(data?.kind === 'show' ? '/api/me/follows/' + id : null);
  const [editing, setEditing] = useState(false);
  const [identify, setIdentify] = useState(false);
  const [editImages, setEditImages] = useState(false);
  const [changes, setChanges] = useState<{ id: string; activity: Activity }>();
  const [actionError, setActionError] = useState('');
  const [busy, setBusy] = useState(false);
  const [previous, setPrevious] = useState<Detail>();
  const [failedLogo, setFailedLogo] = useState<string>();
  const [loadedLogo, setLoadedLogo] = useState<string>();
  if (data && data !== previous) setPrevious(data);
  const item = data ?? previous;
  const active = season ?? item?.selectedSeason;
  if (loading && !item) return <Skeleton hero />;
  if (!item) return <Message retry={refresh}>{error}</Message>;
  const source = sourceLabel(item.video, item.height, item.range);
  const activity = changes?.id === item.id ? changes.activity : item.activity;
  const playable = item.playable ? item : item.kind === 'show' ? item.continueItem : item.kind === 'album'
    ? item.children.find(child => child.playable && (child.activity?.position ?? 0) > 3 && !child.activity?.watched)
      ?? item.children.find(child => child.playable && !child.activity?.watched) ?? item.children.find(child => child.playable) : undefined;
  const resume = playable?.id === item.id ? activity : playable?.activity;
  const position = resume && !resume.watched ? resume.position : 0;
  async function toggle(id: string, key: 'favorite' | 'watchlist' | 'watched', value: boolean) {
    setBusy(true);
    setActionError('');
    try {
      const activity = await api<Activity>('/api/me/media/' + id, { method: 'PATCH', body: { [key]: value } });
      setChanges({ id, activity });
    } catch (error) { setActionError(errorText(error)); }
    finally { setBusy(false); }
  }
  async function toggleFollow() {
    setBusy(true);
    setActionError('');
    try { await api('/api/me/follows/' + item?.id, { method: 'PUT', body: { following: !follow.data?.following } }); follow.refresh(); }
    catch (error) { setActionError(errorText(error)); }
    finally { setBusy(false); }
  }
  const origin = typeof location.state?.catalogPath === 'string' && /^\/(?:explorar|biblioteca\/[a-f0-9-]+|coleccion\/(?:lista|favoritos|historial))(?=\?|$)/i.test(location.state.catalogPath)
    ? location.state.catalogPath as string : null;
  const back = origin ?? (item.parent ? '/media/' + item.parent.id : '/biblioteca/' + item.libraryId);
  const cinematic = item.kind === 'show' || item.kind === 'movie';
  const logo = item.logo ?? (item.lookupLogo ? '/api/playback/' + item.id + '/art/logo' : null);
  const logoVisible = cinematic && logo && logo === loadedLogo && logo !== failedLogo;
  const wideArt = backdrops && (item.backdrop ?? item.thumb ?? item.banner ?? '/api/playback/' + item.id + '/art/still');
  return <article className="page-stack details">
    <Link className="back-link" to={back} state={origin ? { restoreCatalog: true } : undefined}><ArrowLeft size={16} /> {origin ? 'Volver al catálogo' : item.parent?.title ?? item.libraryName}</Link>
    <header className={'detail-hero' + (item.kind === 'episode' ? ' episode-detail-hero' : cinematic && wideArt ? ' collection-detail-hero' : '')}>
      {wideArt && <Art className="detail-backdrop" kind={item.kind} src={item.kind === 'episode' ? item.artwork : wideArt} eager />}
      <div className="hero-wash" />
      {(!cinematic || !wideArt) && <Art className={item.kind === 'episode' ? 'episode-preview' : 'detail-poster'} src={item.artwork} kind={item.kind} eager />}
      <div className="detail-copy">
        <div className="hero-kicker">{mediaLabels[item.kind]}{item.kind === 'episode' && item.season !== null && ' · T' + item.season + ' E' + (item.episode ?? '—')}</div>
        <h1>{!logoVisible && item.title}
          {cinematic && logo && logo !== failedLogo && <img className={'detail-title-logo' + (logoVisible ? '' : ' logo-pending')}
            src={logo} alt={logoVisible ? item.title : ''} onLoad={() => setLoadedLogo(logo)} onError={() => setFailedLogo(logo)} />}
        </h1>
        {item.originalTitle && item.originalTitle !== item.title && <p className="original-title">{item.originalTitle}</p>}
        <div className="hero-meta">
          {item.year && <span>{item.year}</span>}
          {item.edition && <span className="source-chip">{item.edition}</span>}
          {item.rating !== null && <span className="rating"><Star size={14} fill="currentColor" /> {item.rating.toFixed(1)}</span>}
          {item.duration && <span>{duration(item.duration)}</span>}
          {item.artist && <span>{item.artist}</span>}
          {source && <span className="source-chip">{source}</span>}
          {item.kind === 'photo' && <span>{date(item.date)}</span>}
        </div>
        {!!item.genres.length && <div className="tag-list">{item.genres.map(genre => <Link to={'/explorar?genre=' + encodeURIComponent(genre)} key={genre}>{genre}</Link>)}</div>}
        {item.overview && <p className="synopsis">{item.overview}</p>}
        <div className="button-row media-actions">
          {playable && <Link className="button primary" to={'/reproducir/' + playable.id + '?resume=1'}>
            <NovaIcon name="play" size={19} /> {position > 3 ? 'Continuar en ' + clock(position) : playable.id !== item.id && item.kind === 'show' ? 'Reproducir episodio' : 'Reproducir'}
          </Link>}
          {item.kind === 'show' && <button disabled={busy || follow.loading} className="button glass icon-only"
            aria-pressed={Boolean(follow.data?.following)} aria-label={follow.data?.following ? 'Dejar de seguir' : 'Seguir serie'}
            title={follow.data?.following ? 'Dejar de seguir' : 'Seguir serie'} onClick={() => void toggleFollow()}>
            <Bell size={18} fill={follow.data?.following ? 'currentColor' : 'none'} /></button>}
          {item.kind === 'photo' && <a className="button primary" href={'/api/playback/' + item.id + '/art/original'} target="_blank" rel="noreferrer">Abrir imagen</a>}
          <button disabled={busy} className="button glass icon-only" aria-label={activity?.watchlist ? 'Quitar de mi lista' : 'Añadir a mi lista'} title="Mi lista" aria-pressed={Boolean(activity?.watchlist)}
            onClick={() => void toggle(item.id, 'watchlist', !activity?.watchlist)}><Bookmark size={18} fill={activity?.watchlist ? 'currentColor' : 'none'} /></button>
          <button disabled={busy} className="button glass icon-only" aria-label={activity?.favorite ? 'Quitar de favoritos' : 'Añadir a favoritos'} title="Favoritos" aria-pressed={Boolean(activity?.favorite)}
            onClick={() => void toggle(item.id, 'favorite', !activity?.favorite)}><Heart size={18} fill={activity?.favorite ? 'currentColor' : 'none'} /></button>
          <button disabled={busy} className="button glass icon-only" aria-label={activity?.watched ? 'Marcar como no visto' : 'Marcar como visto'} title={activity?.watched ? 'Marcar como no visto' : 'Marcar como visto'}
            aria-pressed={Boolean(activity?.watched)} onClick={() => void toggle(item.id, 'watched', !activity?.watched)}><Check size={19} /></button>
          {account.role === 'admin' && <button className="button glass icon-only" aria-label="Editar metadatos" title="Editar metadatos" aria-expanded={editing} onClick={() => setEditing(!editing)}><Pencil size={17} /></button>}
          {account.role === 'admin' && (cinematic || item.kind === 'episode') && <button className="button glass icon-only" aria-label="Editar imágenes" title="Editar imágenes" aria-haspopup="dialog" onClick={() => setEditImages(true)}><Images size={18} /></button>}
        </div>
        <div className="metadata-links">
          {account.role === 'admin' && item.kind === 'show' && <Link className="text-button" to={'/admin/episodios?serie=' + item.id}>Revisar episodios</Link>}
          {account.role === 'admin' && ['movie','show'].includes(item.kind) && <button className="text-button" aria-expanded={identify} onClick={() => setIdentify(!identify)}><ScanLine size={15} /> Identificar en TMDB</button>}
          {item.tmdbId && cinematic && <a href={'https://www.themoviedb.org/' + (item.kind === 'show' ? 'tv/' : 'movie/') + item.tmdbId} target="_blank" rel="noreferrer">TMDB</a>}
          {item.imdbId && <a href={'https://www.imdb.com/title/' + item.imdbId + '/'} target="_blank" rel="noreferrer">IMDb</a>}
          {item.provider === 'tvmaze' && item.tvmazeId && <a href={'https://www.tvmaze.com/shows/' + item.tvmazeId} target="_blank" rel="noreferrer">TVmaze</a>}
          {item.provider === 'anilist' && item.anilistId && <a href={'https://anilist.co/anime/' + item.anilistId} target="_blank" rel="noreferrer">AniList</a>}
          {item.artworkProvider === 'fanart' && <a href="https://fanart.tv/" target="_blank" rel="noreferrer">Fanart.tv</a>}
        </div>
        {actionError && <Message>{actionError}</Message>}
      </div>
    </header>
    {editImages && <ArtworkEditor item={item} close={() => setEditImages(false)} refresh={refresh} />}
    {identify && <Identify item={item} refresh={refresh} close={() => setIdentify(false)} />}
    {editing && <EditDetails item={item} refresh={refresh} close={() => setEditing(false)} />}
    {item.playable && <Versions item={item} admin={account.role === 'admin'} refresh={refresh} />}
    {item.kind === 'photo' && <Art className="photo-view" kind={item.kind} src={'/api/playback/' + item.id + '/art/original'} alt={item.title} />}
    {item.kind === 'show' && playable && <section className="episode-spotlight" aria-label="Episodio pendiente">
      <Link to={'/media/' + playable.id} className="episode-spotlight-art" tabIndex={-1} aria-hidden="true"><Art kind="episode" src={playable.artwork} /></Link>
      <div className="episode-spotlight-copy"><small>{position > 3 ? 'En curso' : 'A continuación'}</small>
        <Link to={'/media/' + playable.id}><strong>{playable.title}</strong></Link>
        <small>{[playable.season !== null && playable.episode !== null ? 'T' + playable.season + ' · E' + playable.episode : '',
          position > 3 ? 'En ' + clock(position) : duration(playable.duration)].filter(Boolean).join(' · ')}</small>
        {position > 3 && playable.duration && <progress aria-label="Progreso del episodio" max={playable.duration} value={Math.min(position, playable.duration)} />}
      </div>
      <Link className="button secondary" to={'/reproducir/' + playable.id + '?resume=1'}><NovaIcon name="play" size={17} />{position > 3 ? 'Continuar' : 'Reproducir'}</Link>
    </section>}
    {Boolean(item.childTotal || item.seasons?.length) && <Section id="children-title" title={item.kind === 'show' ? 'Episodios' : item.kind === 'album' ? 'Pistas' : 'Fotos'}>
      {item.kind === 'show' && <div className="tabs" aria-label="Temporadas">
        {item.seasons.map(({ number, count }) => <button className={active === number ? 'selected' : ''} aria-pressed={active === number} key={number}
          onClick={() => { setOffset(0); setSeason(number); }}>{number === 0 ? (item.specialsName ?? 'Especiales') : 'Temporada ' + number}<span className="season-count" aria-hidden="true">{count}</span></button>)}</div>}
      {error && <Message retry={refresh}>{error}</Message>}
      {loading ? <Skeleton /> : <div className="episode-list">{item.children.map(child => <Episode key={child.id} item={child} />)}</div>}
      {!loading && item.childTotal > portion && <nav className="pager" aria-label="Paginación de contenido">
        <button className="button secondary" disabled={!offset} onClick={() => setOffset(offset - portion)}><ChevronLeft size={17} /> Anterior</button>
        <span>{offset + 1}–{Math.min(offset + portion, item.childTotal)} de {item.childTotal}</span>
        <button className="button secondary" disabled={offset + portion >= item.childTotal} onClick={() => setOffset(offset + portion)}>Siguiente <ChevronRight size={17} /></button>
      </nav>}
    </Section>}
    {!!item.editions?.length && <Section id="edition-title" title="Otras ediciones">
      <div className="button-row">{item.editions.map(edition => <Link className="button secondary" key={edition.id} to={'/media/' + edition.id}>
        {edition.edition || 'Edición de cine'}
      </Link>)}</div>
    </Section>}
    {account.role === 'admin' && item.playable && item.video && <MaintenanceActions key={item.id} id={item.id} />}
    {!!item.extras?.length && <Section id="extras-title" title="Extras">
      <div className="episode-list">{item.extras.map(extra => <Link className="episode-row" to={'/reproducir/' + extra.id} key={extra.id}>
        <span className="episode-image"><Art src={extra.artwork} kind={extra.kind} /></span>
        <span className="episode-copy"><strong>{extra.title}</strong><small>{extra.extraType}</small></span>
      </Link>)}</div>
    </Section>}
    {cinematic && <ArtworkGallery item={logoVisible ? { ...item, logo } : item} />}
    {cinematic && Boolean(item.genres.length) && <RelatedTitles id={item.id} />}
    {(item.cast.length > 0 || item.director) && <Section id="cast-title" title="Reparto y equipo">
      <div className="cast-grid">{[...(item.director ? [{ name: item.director, role: 'Dirección' }] : []), ...item.cast].map((member, index) =>
        <div className="cast-member" key={member.name + index}><span aria-hidden="true">{member.name.split(' ').slice(0, 2).map(part => part[0]).join('')}</span><strong>{member.name}</strong><small>{member.role}</small></div>)}</div>
    </Section>}
    {item.next && <Link className="button secondary next-detail" to={'/reproducir/' + item.next.id + '?resume=1'}>Siguiente episodio <ChevronRight size={17} /></Link>}
  </article>;
}
