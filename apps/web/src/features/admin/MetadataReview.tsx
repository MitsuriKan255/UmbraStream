import { ArrowUpRight, ChevronLeft, ChevronRight, Database, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Art, Empty, Message, Skeleton } from '../../components/ui';
import { api, errorText, useResource } from '../../lib/api';

const names = { tmdb: 'TMDB', imdb: 'IMDb', anilist: 'AniList', fanart: 'Fanart.tv', tvmaze: 'TVmaze' } as const;
const issues = { all: 'Todas', logo: 'Sin logotipo guardado', overview: 'Sin sinopsis', identity: 'Sin identificador' };
type Provider = keyof typeof names;
type Issue = keyof typeof issues;
type Review = { items: { id: string; title: string; library: string; kind: 'show' | 'movie'; provider: Provider | null; issues: Issue[] }[];
  counts: Record<Issue | 'total', number> };

export function MetadataReview() {
  const [filter, setFilter] = useState<Issue>('all');
  const [offset, setOffset] = useState(0);
  const [pending, setPending] = useState('');
  const [message, setMessage] = useState<{ text: string; error?: boolean }>();
  const [checks, setChecks] = useState<Partial<Record<Provider, { text: string; error?: boolean }>>>({});
  const providers = useResource<Record<Provider, boolean>>('/api/admin/metadata/providers');
  const review = useResource<Review>('/api/admin/metadata/review?issue=' + filter + '&offset=' + offset);

  async function run(key: string, action: () => Promise<void>, failed: (text: string) => void) {
    setPending(key);
    try { await action(); }
    catch (error) { failed(errorText(error)); }
    finally { setPending(''); }
  }
  function probe(provider: Provider) {
    void run(provider, async () => {
      await api('/api/admin/metadata/probe', { method: 'POST', body: { provider } });
      setChecks(state => ({ ...state, [provider]: { text: 'Prueba correcta' } }));
    }, text => setChecks(state => ({ ...state, [provider]: { text, error: true } })));
  }
  function refresh(id: string, part: 'metadata' | 'logo') {
    setMessage(undefined);
    void run(id + part, async () => {
      const result = await api<{ changed: boolean; message: string }>('/api/admin/metadata/' + id + '/refresh', { method: 'POST', body: { part } });
      setMessage({ text: result.message, error: !result.changed });
      if (result.changed) { if (review.data?.items.length === 1 && offset) setOffset(Math.max(0, offset - 24)); else review.refresh(); }
    }, text => setMessage({ text, error: true }));
  }

  return <div className="page-stack">
    <section className="panel"><div className="panel-heading"><h2><Database size={19} /> Probar proveedores</h2>
      <Link to="/admin/metadatos" className="section-link">Configurar <ArrowUpRight size={16} /></Link></div>
      {providers.error && <Message retry={providers.refresh}>{providers.error}</Message>}
      <div className="provider-grid">{(Object.keys(names) as Provider[]).map(provider => <div className="provider-card" key={provider}>
        <strong>{names[provider]}</strong>
        <small role="status" className={checks[provider]?.error ? 'danger-text' : ''}>{checks[provider]?.text ??
          (providers.loading ? 'Consultando…' : providers.data?.[provider] ? 'Habilitado' : 'Pendiente de activar o configurar')}</small>
        <button className="button secondary compact" disabled={Boolean(pending)} onClick={() => probe(provider)} aria-label={'Probar ' + names[provider]}>{pending === provider ? 'Probando…' : 'Probar'}</button>
      </div>)}</div>
    </section>
    <section className="panel"><div className="panel-heading"><h2>Títulos por revisar</h2></div>
      <div className="tabs" aria-label="Filtrar pendientes">{(Object.keys(issues) as Issue[]).map(issue => <button key={issue} aria-pressed={filter === issue}
        className={filter === issue ? 'selected' : ''} onClick={() => { setFilter(issue); setOffset(0); }}>{issues[issue]}{review.data && issue !== 'all' && ' · ' + review.data.counts[issue]}</button>)}</div>
      {message && (message.error ? <Message>{message.text}</Message> : <p className="success-text" role="status">{message.text}</p>)}
      {review.error && <Message retry={review.refresh}>{review.error}</Message>}
      {review.loading && <Skeleton />}
      {review.data?.items.length === 0 && <Empty icon={Database} title="Sin pendientes en esta vista" />}
      <div className="admin-list">{review.data?.items.map(item => <article className="admin-item" key={item.id}>
        <Art className="review-thumb" kind={item.kind} src={'/api/playback/' + item.id + '/art/poster'} />
        <div className="admin-item-main"><Link to={'/media/' + item.id}><strong>{item.title}</strong></Link>
          <small>{[item.library, item.provider ? names[item.provider] : null, ...item.issues.map(issue => issues[issue])].filter(Boolean).join(' · ')}</small></div>
        <div className="button-row">
          <button className="button secondary compact" disabled={Boolean(pending)} onClick={() => refresh(item.id, 'logo')}><RefreshCw size={14} /> {pending === item.id + 'logo' ? 'Actualizando…' : 'Actualizar logo'}</button>
          <button className="button plain compact" disabled={Boolean(pending)} onClick={() => refresh(item.id, 'metadata')}>{pending === item.id + 'metadata' ? 'Actualizando…' : 'Actualizar ficha'}</button>
        </div>
      </article>)}</div>
      {(offset > 0 || (review.data?.counts.total ?? 0) > 24) && <nav className="pager" aria-label="Páginas de revisión">
        <button className="button secondary" disabled={offset === 0} onClick={() => setOffset(offset - 24)}><ChevronLeft size={16} /> Anterior</button>
        <span>{offset + 1}–{offset + (review.data?.items.length ?? 0)} de {review.data?.counts.total ?? 0}</span>
        <button className="button secondary" disabled={offset + 24 >= (review.data?.counts.total ?? 0)} onClick={() => setOffset(offset + 24)}>Siguiente <ChevronRight size={16} /></button>
      </nav>}
    </section>
  </div>;
}
