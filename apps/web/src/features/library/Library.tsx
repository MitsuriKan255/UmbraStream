import { Bookmark, ChevronLeft, ChevronRight, Film, Search } from 'lucide-react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import type { CatalogPage, Library as LibraryType } from '../../../../../packages/shared';
import { Empty, LibraryIcon, Message, Skeleton } from '../../components/ui';
import { useDebouncedValue, useResource } from '../../lib/api';
import { CatalogGrid } from './CatalogGrid';
import { libraryLabels } from '../../lib/format';

function Pager({ total, offset, limit, move }: { total: number; offset: number; limit: number; move: (value: number) => void }) {
  if (total <= limit) return null;
  return <nav className="pager" aria-label="Paginación">
    <button className="button secondary" disabled={!offset} onClick={() => move(Math.max(0, offset - limit))}><ChevronLeft size={17} /> Anterior</button>
    <span>{offset + 1}–{Math.min(offset + limit, total)} de {total}</span>
    <button className="button secondary" disabled={offset + limit >= total} onClick={() => move(offset + limit)}>Siguiente <ChevronRight size={17} /></button>
  </nav>;
}

export function Catalog({ pageSize: limit = 24 }: { pageSize?: number }) {
  const { id } = useParams();
  const [query, setQuery] = useSearchParams();
  const term = query.get('q') ?? '';
  const settledTerm = useDebouncedValue(term, 150);
  const libs = useResource<LibraryType[]>(id ? '/api/libraries' : null);
  const active = libs.data?.find(lib => lib.id === id);
  const params = new URLSearchParams();
  for (const name of ['genre','year','rating','seen','sort','offset','kind']) {
    const value = query.get(name);
    if (value) params.set(name, value);
  }
  if (settledTerm.trim()) params.set('q', settledTerm.trim());
  if (id) params.set('library', id);
  params.set('limit', String(limit));
  const page = useResource<CatalogPage>('/api/media?' + params);
  const options = useResource<{ genres: string[]; years: number[] }>('/api/media/options' + (id ? '?library=' + id : ''));
  const update = (name: string, value: string) => {
    const next = new URLSearchParams(query);
    if (name !== 'offset') next.delete('offset');
    if (value) next.set(name, value);
    else next.delete(name);
    setQuery(next, { replace: name === 'q' });
  };
  if (id && libs.error && !libs.data) return <Message retry={libs.refresh}>{libs.error}</Message>;
  if (id && libs.data && !active) return <Empty title="Biblioteca no disponible" action={<Link to="/" className="button secondary">Volver al inicio</Link>} />;
  return <section className="page-stack">
    <header className="page-heading">
      {active && <span className="eyebrow"><LibraryIcon kind={active.kind} size={17} /> {libraryLabels[active.kind]}</span>}
      <h1>{active?.name ?? (id ? 'Biblioteca' : 'Explorar')}</h1>
      <p>{page.data ? page.data.total + (page.data.total === 1 ? ' resultado' : ' resultados') : 'Busca y filtra tu colección.'}</p>
    </header>
    <div className="filters">
      <label className="filter-search"><Search size={17} /><span className="sr-only">Buscar por título</span>
        <input placeholder={id ? 'Buscar en esta biblioteca' : 'Buscar series o películas'} value={term} maxLength={120} onChange={e => update('q', e.target.value)} /></label>
      {!id && <label><span className="sr-only">Tipo de contenido</span><select value={query.get('kind') ?? ''} onChange={e => update('kind', e.target.value)}>
        <option value="">Todo</option><option value="show">Series</option><option value="movie">Películas</option>
      </select></label>}
      <label><span className="sr-only">Género</span><select value={query.get('genre') ?? ''} onChange={e => update('genre', e.target.value)}>
        <option value="">Género</option>{options.data?.genres.map(genre => <option key={genre}>{genre}</option>)}</select></label>
      <label><span className="sr-only">Año</span><select value={query.get('year') ?? ''} onChange={e => update('year', e.target.value)}>
        <option value="">Año</option>{options.data?.years.map(year => <option key={year}>{year}</option>)}</select></label>
      <label><span className="sr-only">Puntuación</span><select value={query.get('rating') ?? ''} onChange={e => update('rating', e.target.value)}>
        <option value="">Puntuación</option>{[5,6,7,8,9].map(rating => <option key={rating} value={rating}>{rating} o más</option>)}</select></label>
      <label><span className="sr-only">Estado de visionado</span><select value={query.get('seen') ?? ''} onChange={e => update('seen', e.target.value)}>
        <option value="">Estado</option><option value="watched">Visto</option><option value="unwatched">No visto</option></select></label>
      <label><span className="sr-only">Ordenar</span><select value={query.get('sort') ?? (term.trim() ? 'relevance' : 'recent')} onChange={e => update('sort', e.target.value === 'relevance' ? '' : e.target.value)}>
        {term.trim() && <option value="relevance">Relevancia</option>}
        <option value="recent">Recientes</option><option value="title">Título</option><option value="rating">Mejor valorados</option></select></label>
    </div>
    {page.error && <Message retry={page.refresh}>{page.error}</Message>}
    {page.loading ? <Skeleton /> : page.data?.items.length ? <>
      <CatalogGrid items={page.data.items} />
      <Pager total={page.data.total} offset={page.data.offset} limit={limit} move={value => update('offset', String(value))} />
    </> : !page.error && <Empty icon={Film} title="No hay resultados">{query.size ? 'Prueba con otros filtros.' : 'Los archivos escaneados aparecerán aquí.'}</Empty>}
  </section>;
}

const collections = {
  lista: { title: 'Mi lista', key: 'watchlist', empty: 'Guarda contenido desde su ficha para verlo más tarde.' },
  favoritos: { title: 'Favoritos', key: 'favorites', empty: 'Marca tus títulos favoritos desde sus fichas.' },
  historial: { title: 'Historial', key: 'history', empty: 'Los elementos que reproduzcas aparecerán aquí.' }
};
export function Collections({ pageSize: limit = 24 }: { pageSize?: number }) {
  const { tab = 'lista' } = useParams();
  const selected = collections[tab as keyof typeof collections] ?? collections.lista;
  const [query, setQuery] = useSearchParams();
  const offset = Math.max(0, Number(query.get('offset')) || 0);
  const page = useResource<CatalogPage>('/api/me/' + selected.key + '?limit=' + limit + '&offset=' + offset);
  return <section className="page-stack">
    <header className="page-heading"><h1>{selected.title}</h1></header>
    <nav className="tabs" aria-label="Colecciones personales">
      {Object.entries(collections).map(([key, value]) => <Link key={key} className={value === selected ? 'selected' : ''} aria-current={value === selected ? 'page' : undefined} to={'/coleccion/' + key}>{value.title}</Link>)}
    </nav>
    {page.error && <Message retry={page.refresh}>{page.error}</Message>}
    {page.loading ? <Skeleton /> : page.data?.items.length ? <>
      <CatalogGrid items={page.data.items} />
      <Pager total={page.data.total} offset={offset} limit={limit} move={value => setQuery({ offset: String(value) })} />
    </> : !page.error && <Empty icon={Bookmark} title="La colección está vacía">{selected.empty}</Empty>}
  </section>;
}
