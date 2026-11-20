import { Search } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { Detail } from '../../../../../packages/shared';
import { Message } from '../../components/ui';
import { api, errorText } from '../../lib/api';

type Match = { id: string; title: string; year?: string; originalTitle?: string; overview?: string };
export function Identify({ item, close, refresh }: { item: Detail; close: () => void; refresh: () => void }) {
  const [results, setResults] = useState<Match[]>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const route = '/api/media/' + item.id + '/identify';
  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    setResults(undefined);
    try { setResults(await api<Match[]>(route + '?' + new URLSearchParams({ q: String(data.get('title')) }))); }
    catch (error) { setError(errorText(error)); }
    finally { setBusy(false); }
  }
  async function select(tmdbId: string) {
    setBusy(true);
    setError('');
    try { await api(route, { method: 'PUT', body: { tmdbId } }); refresh(); close(); }
    catch (error) { setError(errorText(error)); }
    finally { setBusy(false); }
  }
  return <section className="panel metadata-edit">
    <div className="panel-heading"><h2>Identificar en TMDB</h2><button className="button secondary compact" onClick={close}>Cerrar</button></div>
    <form className="form-stack" onSubmit={search}>
      <label>Título para buscar<input name="title" defaultValue={item.title} maxLength={240} required /></label>
      <div><button className="button primary" disabled={busy}><Search size={17} /> Buscar coincidencias</button></div>
    </form>
    {error && <Message>{error}</Message>}
    {results && (results.length ? <div className="metadata-matches">{results.map(match => <article key={match.id}>
      <div><strong>{match.title}{match.year ? ' · ' + match.year : ''}</strong>
        {match.originalTitle && match.originalTitle !== match.title && <small>{match.originalTitle}</small>}
        {match.overview && <p>{match.overview}</p>}</div>
      <button className="button secondary compact" disabled={busy} onClick={() => void select(match.id)}>Usar ficha</button>
    </article>)}</div> : <p>No se encontraron coincidencias.</p>)}
  </section>;
}
