import { Clapperboard, Search } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { Detail, SearchResults } from '../../../../../packages/shared';
import { Art, Message } from '../../components/ui';
import { useDebouncedValue, useResource } from '../../lib/api';

export function DiagnosticPicker() {
  const [text, setText] = useState('');
  const [selected, setSelected] = useState('');
  const [season, setSeason] = useState<number>();
  const [episode, setEpisode] = useState('');
  const term = useDebouncedValue(text.trim(), 200);
  const results = useResource<SearchResults>(term ? '/api/search?q=' + encodeURIComponent(term) : null);
  const detail = useResource<Detail>(selected ? '/api/media/' + selected + '?season=' + (season ?? 'auto') + '&limit=200' : null);
  const media = detail.data;
  const episodes = media?.children.filter(item => item.playable && item.kind === 'episode') ?? [];
  const playable = media?.kind === 'show' ? episodes.find(item => item.id === episode) ?? episodes[0] : media?.playable ? media : undefined;
  function select(id: string) { setSelected(id); setSeason(undefined); setEpisode(''); }
  return <section className="panel page-stack">
    <div className="panel-heading"><h2>Prueba de reproducción</h2></div>
    <p className="muted">Elige una película o serie de tu biblioteca para medir su reproducción en este dispositivo.</p>
    <label className="form-stack"><span>Buscar en el catálogo</span>
      <input type="search" value={text} placeholder="Título de la película o serie" onChange={event => { setText(event.target.value); select(''); }} /></label>
    {results.error && <Message retry={results.refresh}>{results.error}</Message>}
    {results.data?.items.length === 0 && <p role="status"><Search size={16} /> Sin resultados</p>}
    <div className="admin-list diagnostic-results">{results.data?.items.map(item => <button key={item.id} type="button"
      className="admin-item" aria-pressed={selected === item.id} onClick={() => select(item.id)}>
      <Art src={item.artwork} kind={item.kind} className="diagnostic-art" />
      <span className="admin-item-main"><strong>{item.title}</strong><small>{item.year ?? (item.kind === 'show' ? 'Serie' : 'Película')}</small></span>
    </button>)}</div>
    {detail.error && <Message retry={detail.refresh}>{detail.error}</Message>}
    {media?.kind === 'show' && <div className="form-columns">
      <label>Temporada<select value={media.selectedSeason ?? ''} onChange={event => { setSeason(Number(event.target.value)); setEpisode(''); }}>
        {media.seasons.map(item => <option key={item.number} value={item.number}>{item.number ? 'Temporada ' + item.number : 'Especiales'}</option>)}
      </select></label>
      <label>Episodio<select value={playable?.id ?? ''} onChange={event => setEpisode(event.target.value)}>
        {episodes.map(item => <option key={item.id} value={item.id}>{item.episode ? item.episode + '. ' : ''}{item.title}</option>)}
      </select></label>
    </div>}
    {media && !playable && <p>Esta selección no tiene un vídeo disponible.</p>}
    {playable && <Link className="button primary" to={'/reproducir/' + playable.id + '?diagnostico=1'}>
      <Clapperboard size={18} /> Probar {playable.title}
    </Link>}
  </section>;
}
