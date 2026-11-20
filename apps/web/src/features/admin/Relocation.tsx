import { FolderInput, RefreshCw } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { Library, RelocationPreview } from '../../../../../packages/shared';
import { Message } from '../../components/ui';
import { api, errorText, useResource } from '../../lib/api';

type Move = { rootId: string; folder: string; destination: string };

export function Relocation({ library, cancel, done }: { library: Library; cancel: () => void; done: (result: { files: number; titles: number; jobId: string }) => void }) {
  const [move, setMove] = useState<Move>({ rootId: library.roots?.[0]?.id ?? '', folder: '', destination: '' });
  const [review, setReview] = useState<RelocationPreview>();
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState('');
  const endpoint = '/api/libraries/' + library.id + '/relocation';
  const pause = useResource<{ until: number | null }>(endpoint + '/pause');
  const until = pause.data?.until;
  async function hold(paused: boolean) {
    setBusy(true); setIssue('');
    try { await api(endpoint + '/pause', { method: 'PUT', body: { paused } }); pause.refresh(); }
    catch (error) { setIssue(errorText(error)); }
    finally { setBusy(false); }
  }
  const update = (key: keyof Move, value: string) => { setMove(previous => ({ ...previous, [key]: value })); setReview(undefined); setIssue(''); };
  async function verify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setIssue(''); setReview(undefined);
    try { setReview(await api<RelocationPreview>(endpoint + '/preview', { method: 'POST', body: move })); }
    catch (error) { setIssue(errorText(error)); }
    finally { setBusy(false); }
  }
  async function apply() {
    if (!review || review.issues) return;
    setBusy(true); setIssue('');
    try { done(await api<{ files: number; titles: number; jobId: string }>(endpoint, { method: 'POST', body: { ...move, revision: review.revision } })); }
    catch (error) { setIssue(errorText(error)); }
    finally { setBusy(false); }
  }
  return <section className="panel page-stack">
    <div className="panel-heading"><h2>Reubicar carpeta de {library.name}</h2>
      <button className="button secondary compact" disabled={busy} onClick={cancel}>Cerrar</button></div>
    <p>Para proteger las fichas mientras mueves archivos desde Finder, pausa antes el escaneo de esta biblioteca. Conserva los nombres y la estructura interna.</p>
    <div className="button-row">
      <button className="button secondary compact" disabled={busy || pause.loading} onClick={() => void hold(!until)}>
        {until ? 'Reanudar escaneo' : 'Pausar escaneo para el traslado'}</button>
      {until && <small className="muted">Escaneo en pausa hasta {new Date(until).toLocaleString('es-ES')}. Al confirmar el traslado se reanudará.</small>}
    </div>
    {pause.error && <Message retry={pause.refresh}>{pause.error}</Message>}
    <form className="form-stack" onSubmit={verify}>
      <label>Raíz de origen<select value={move.rootId} onChange={event => update('rootId', event.target.value)} required disabled={busy}>
        {library.roots?.map(root => <option key={root.id} value={root.id}>{root.path}</option>)}
      </select></label>
      <label>Subcarpeta de origen <small>Opcional. Déjala vacía para reubicar toda la raíz.</small>
        <input value={move.folder} placeholder="Anime/Nombre de la serie" onChange={event => update('folder', event.target.value)} disabled={busy} maxLength={4096} /></label>
      <label>Ruta absoluta de destino
        <input value={move.destination} placeholder="/Volumes/Multimedia/Series" onChange={event => update('destination', event.target.value)}
          required disabled={busy} maxLength={4096} /></label>
      <button className="button secondary" disabled={busy}><RefreshCw size={16} /> {busy && !review ? 'Comprobando…' : 'Comprobar destino'}</button>
    </form>
    {issue && <Message>{issue}</Message>}
    {review && <div className="review-confirm page-stack">
      <div className="review-metrics">
        <div><strong>{review.files}</strong><span>Archivos indexados</span></div>
        <div><strong>{review.titles}</strong><span>Fichas afectadas</span></div>
        <div><strong>{review.issues}</strong><span>Incidencias</span></div>
      </div>
      <div className="review-paths"><small>Origen</small><strong>{review.origin}</strong><small>Destino</small><strong>{review.destination}</strong></div>
      {review.addRoot && <p>Se añadirá esta raíz a la biblioteca y se escaneará su contenido. <strong>{review.targetRoot}</strong></p>}
      {review.issues > 0 && <ul className="review-problems">{review.problems.map(({ path, reason }, index) => <li key={path + index}><strong>{path}</strong><small>{reason}</small></li>)}</ul>}
      {review.issues > review.problems.length && <p>Y {review.issues - review.problems.length} incidencias más.</p>}
      <button className="button primary" disabled={busy || !!review.issues} onClick={() => void apply()}><FolderInput size={17} /> {busy ? 'Aplicando cambios…' : 'Confirmar reubicación'}</button>
    </div>}
  </section>;
}
