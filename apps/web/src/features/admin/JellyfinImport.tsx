import { ArrowRight, Check, FileInput } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { JellyfinReview, User } from '../../../../../packages/shared';
import { Message, Skeleton } from '../../components/ui';
import { api, errorText, useResource } from '../../lib/api';
import { clock } from '../../lib/format';

type Status = 'all' | keyof JellyfinReview['counts'];
const statuses: Record<Status, string> = { all: 'Todos', matched: 'Coincidencias', ambiguous: 'Por revisar', missing: 'Sin coincidencia' };

export function JellyfinImport({ account }: { account: User }) {
  const users = useResource<User[]>('/api/users');
  const [id, setId] = useState('');
  const [filter, setFilter] = useState<Status>('all');
  const [offset, setOffset] = useState(0);
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [skip, setSkip] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState('');
  const [result, setResult] = useState<{ updated: number; unchanged: number; skipped: number }>();
  const data = useResource<JellyfinReview>(id ? '/api/admin/jellyfin/' + id + '?status=' + filter + '&offset=' + offset : null);
  const review = data.data;

  async function preview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setIssue('');
    setResult(undefined);
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form));
    const password = form.elements.namedItem('password');
    if (password instanceof HTMLInputElement) password.value = '';
    try {
      const response = await api<{ id: string }>('/api/admin/jellyfin/preview', { method: 'POST', body: values });
      setPicks({}); setSkip([]); setOffset(0); setFilter('all'); setId(response.id);
    } catch (error) { setIssue(errorText(error)); }
    finally { setBusy(false); }
  }
  async function apply() {
    setBusy(true);
    setIssue('');
    try {
      const result = await api<{ updated: number; unchanged: number; skipped: number }>('/api/admin/jellyfin/' + id + '/apply',
        { method: 'POST', body: { choices: Object.fromEntries(Object.entries(picks).filter(([, value]) => value)), skip } });
      setResult(result);
      setId('');
    } catch (error) { setIssue(errorText(error)); }
    finally { setBusy(false); }
  }

  return <div className="page-stack">
    {!id && <section className="panel page-stack">
      <h2>Traer actividad de Jellyfin</h2>
      <p>Importa vistos, favoritos y puntos de reanudación de una cuenta cada vez. Revisa qué fichas de UmbraStream recibirán los datos.</p>
      <form className="form-stack" onSubmit={preview}>
        <label>Dirección local de Jellyfin<input type="url" name="url" defaultValue="http://localhost:8096" maxLength={500} required disabled={busy} /></label>
        <div className="form-columns">
          <label>Usuario de Jellyfin<input name="username" autoComplete="off" maxLength={160} required disabled={busy} /></label>
          <label>Contraseña de Jellyfin<input type="password" name="password" autoComplete="off" maxLength={500} disabled={busy} /></label>
        </div>
        <label>Cuenta de destino<select name="target" defaultValue={account.id} disabled={busy}>
          <option value={account.id}>{account.name}</option>
          {users.data?.filter(user => user.active && user.id !== account.id).map(user => <option key={user.id} value={user.id}>{user.name} · @{user.username}</option>)}
        </select></label>
        {users.error && <Message retry={users.refresh}>{users.error}</Message>}
        <button className="button primary" disabled={busy}><FileInput size={17} />{busy ? 'Leyendo actividad de Jellyfin…' : 'Preparar vista previa'}</button>
      </form>
    </section>}
    {data.loading && <Skeleton />}
    {data.error && <Message retry={data.refresh}>{data.error}</Message>}
    {issue && <Message>{issue}</Message>}
    {result && <section className="panel page-stack" role="status"><h2>Importación terminada</h2>
      <p>{result.updated} fichas actualizadas · {result.unchanged} ya estaban al día · {result.skipped} registros omitidos</p>
    </section>}
    {review && <section className="panel page-stack">
      <div className="panel-heading"><h2>Actividad de {review.source}</h2>
        <button className="button secondary compact" disabled={busy} onClick={() => { setId(''); setIssue(''); }}>Cancelar importación</button></div>
      <div className="review-metrics">
        <div><strong>{review.counts.matched}</strong><span>Coincidencias</span></div>
        <div><strong>{review.counts.ambiguous}</strong><span>Por revisar</span></div>
        <div><strong>{review.counts.missing}</strong><span>Sin coincidencia</span></div>
      </div>
      {review.invalid > 0 && <p className="muted">{review.invalid} registros de Jellyfin tenían un formato que no se pudo leer.</p>}
      <label>Mostrar<select value={filter} disabled={busy} onChange={event => { setFilter(event.target.value as Status); setOffset(0); }}>
        {Object.entries(statuses).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
      </select></label>
      <div className="review-list">
        {review.items.map(row => <article key={row.id} className="review-row">
          <div><strong>{row.title}</strong>
            {row.series && <small>{row.series}{row.season != null && row.episode != null ? ' · T' + row.season + ' E' + row.episode : ''}</small>}
            <small>{[row.watched ? 'Visto' : null, row.favorite ? 'Favorito' : null, row.position ? 'Continuar en ' + clock(row.position) : null].filter(Boolean).join(' · ')}</small>
          </div>
          <div>
            {row.status === 'matched' && <><label className="checkbox"><input type="checkbox" checked={!skip.includes(row.id)} disabled={busy}
              onChange={event => setSkip(previous => event.target.checked ? previous.filter(id => id !== row.id) : [...previous, row.id])} /> Importar en {row.options[0].title}</label>
              <small>{row.options[0].library} · {row.method}</small></>}
            {row.status === 'ambiguous' && <label><small>{row.method}</small><select aria-label={'Destino para ' + row.title} disabled={busy}
              value={picks[row.id] ?? ''} onChange={event => setPicks(known => ({ ...known, [row.id]: event.target.value }))}>
              <option value="">Omitir</option>{row.options.map(option => <option key={option.id} value={option.id}>
                {option.title} · {option.library}{option.year ? ' · ' + option.year : ''}{option.season != null ? ' · T' + option.season + ' E' + option.episode : ''}
              </option>)}
            </select></label>}
            {row.status === 'missing' && <small>Sin ficha equivalente en el catálogo de esta cuenta</small>}
          </div>
        </article>)}
        {!review.items.length && <p className="muted">Sin resultados para este filtro.</p>}
      </div>
      {review.total > 30 && <nav aria-label="Páginas de la importación" className="button-row">
        <button className="button secondary compact" disabled={!offset || busy} onClick={() => setOffset(offset - 30)}>Anterior</button>
        <span>{offset + 1}–{Math.min(offset + 30, review.total)} de {review.total}</span>
        <button className="button secondary compact" disabled={offset + 30 >= review.total || busy} onClick={() => setOffset(offset + 30)}>Siguiente <ArrowRight size={15} /></button>
      </nav>}
      <div className="button-row">
        <button className="button primary" disabled={busy || review.counts.matched - skip.length + Object.values(picks).filter(Boolean).length === 0}
          onClick={() => void apply()}><Check size={17} /> {busy ? 'Importando…' : 'Confirmar e importar'}</button>
        <small className="muted">El progreso más reciente de UmbraStream se conserva.</small>
      </div>
    </section>}
  </div>;
}
