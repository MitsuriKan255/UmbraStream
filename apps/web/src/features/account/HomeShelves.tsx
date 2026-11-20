import { ArrowDown, ArrowUp, Pin, Plus, X } from 'lucide-react';
import type { Library, SavedShelf } from '../../../../../packages/shared';
import { useResource } from '../../lib/api';

const kinds = [['all', 'Películas y series'], ['movie', 'Películas'], ['show', 'Series'], ['episode', 'Episodios'], ['special', 'Especiales']] as const;

export function HomeShelves({ shelves, update }: { shelves: SavedShelf[]; update: (shelves: SavedShelf[]) => void }) {
  const { data: libraries } = useResource<Library[]>('/api/libraries');
  const { data: facets } = useResource<{ genres: string[] }>('/api/media/options');
  function add(options: Partial<SavedShelf> = {}) {
    const id = Array.from(crypto.getRandomValues(new Uint8Array(8)), byte => byte.toString(16).padStart(2, '0')).join('');
    update([...shelves, { id, name: 'Mi nueva fila', kind: 'all', order: 'recent', genre: '', library: '', unwatched: false, uhd: false, ...options }]);
  }
  function move(index: number, direction: number) {
    const rows = [...shelves];
    [rows[index], rows[index + direction]] = [rows[index + direction], rows[index]];
    update(rows);
  }
  function set(id: string, fields: Partial<SavedShelf>) {
    update(shelves.map(row => row.id === id ? { ...row, ...fields } : row));
  }
  return <div className="pinned-shelves">
    <h2><Pin size={18} /> Filas fijadas en Inicio</h2>
    <div className="button-row">
      <button type="button" className="button secondary compact" disabled={shelves.length >= 8} onClick={() => add({ name: 'Anime pendiente', kind: 'show', genre: 'Animación', unwatched: true })}>Anime pendiente</button>
      <button type="button" className="button secondary compact" disabled={shelves.length >= 8} onClick={() => add({ name: 'Películas 4K', kind: 'movie', uhd: true })}>Películas 4K</button>
      <button type="button" className="button secondary compact" disabled={shelves.length >= 8} onClick={() => add({ name: 'Especiales sin ver', kind: 'special', unwatched: true })}>Especiales sin ver</button>
      <button type="button" className="button plain compact" disabled={shelves.length >= 8} onClick={() => add()}><Plus size={17} /> Nueva fila</button>
    </div>
    {shelves.map((row, index) => <div className="saved-shelf panel" key={row.id}>
      <div className="saved-shelf-heading"><label>Nombre de la fila<input maxLength={60} required value={row.name} onChange={event => set(row.id, { name: event.target.value })} /></label>
        <div className="button-row">
          <button type="button" className="icon-button" disabled={index === 0} aria-label={'Subir ' + row.name} onClick={() => move(index, -1)}><ArrowUp size={17} /></button>
          <button type="button" className="icon-button" disabled={index === shelves.length - 1} aria-label={'Bajar ' + row.name} onClick={() => move(index, 1)}><ArrowDown size={17} /></button>
          <button type="button" className="icon-button" aria-label={'Quitar ' + row.name} onClick={() => update(shelves.filter(shelf => shelf.id !== row.id))}><X size={17} /></button>
        </div></div>
      <div className="form-columns">
        <label>Contenido<select value={row.kind} onChange={event => set(row.id, { kind: event.target.value as SavedShelf['kind'] })}>
          {kinds.map(([kind, name]) => <option key={kind} value={kind}>{name}</option>)}
        </select></label>
        <label>Biblioteca<select value={row.library} onChange={event => set(row.id, { library: event.target.value })}>
          <option value="">Todas</option>
          {row.library && !libraries?.some(library => library.id === row.library) && <option value={row.library}>Biblioteca no disponible</option>}
          {libraries?.map(library => <option key={library.id} value={library.id}>{library.name}</option>)}
        </select></label>
        <label>Género<select value={row.genre} onChange={event => set(row.id, { genre: event.target.value })}>
          <option value="">Todos</option>
          {[...new Set(['Animación', ...(row.genre ? [row.genre] : []), ...facets?.genres ?? []])].map(genre => <option key={genre} value={genre}>{genre}</option>)}
        </select></label>
        <label>Orden<select value={row.order} onChange={event => set(row.id, { order: event.target.value as SavedShelf['order'] })}>
          <option value="recent">Más recientes</option><option value="title">Título</option><option value="rating">Puntuación</option>
        </select></label>
      </div>
      <div className="button-row">
        <label className="checkbox"><input type="checkbox" checked={row.unwatched} onChange={event => set(row.id, { unwatched: event.target.checked })} /> Solo sin ver</label>
        <label className="checkbox"><input type="checkbox" checked={row.uhd} onChange={event => set(row.id, { uhd: event.target.checked })} /> Solo 4K</label>
      </div>
    </div>)}
  </div>;
}
