import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import type { EpisodeReview as Report, SearchResults } from '../../../../../packages/shared';
import { Message, Skeleton } from '../../components/ui';
import { useDebouncedValue, useResource } from '../../lib/api';

type Source = Report['source'];
const providers = { local: 'Archivos locales', tmdb: 'TMDB', tvmaze: 'TVmaze' };
const issues: Record<Report['issues'][number]['kind'], string> = { unnumbered: 'Sin número', duplicate: 'Número repetido',
  combined: 'Episodios combinados', file: 'Archivo y ficha discrepan', reference: 'Orden del proveedor' };

export function EpisodeReview() {
  const [query, setQuery] = useSearchParams();
  const [term, setTerm] = useState('');
  const search = useDebouncedValue(term.trim(), 180);
  const series = query.get('serie');
  const requested = query.get('referencia') ?? 'local';
  const season = query.get('temporada') ?? '';
  const hits = useResource<SearchResults>(search.length ? '/api/search?kind=show&q=' + encodeURIComponent(search) : null);
  const report = useResource<Report>(series ? '/api/admin/episodes/' + encodeURIComponent(series) +
    '?' + new URLSearchParams({ reference: requested, ...(season ? { season } : {}) }) : null);
  const data = report.data;
  const update = (key: string, value: string) => {
    const next = new URLSearchParams(query);
    next.set(key, value);
    setQuery(next, { replace: true });
  };
  return <div className="page-stack">
    <section className="panel page-stack">
      <h2>Elegir serie</h2>
      <label>Buscar una serie<input type="search" value={term} onChange={event => setTerm(event.target.value)} placeholder="Título de la serie" /></label>
      {hits.error && <Message retry={hits.refresh}>{hits.error}</Message>}
      {hits.data?.items.length === 0 && <p className="muted">Sin series que coincidan.</p>}
      {hits.data?.items.length ? <div className="review-list">{hits.data.items.map(item => <button type="button" className="button secondary"
        key={item.id} aria-pressed={series === item.id} onClick={() => { setQuery({ serie: item.id }); setTerm(''); }}>{item.title}{item.year ? ' · ' + item.year : ''}</button>)}</div> : null}
    </section>
    {report.error && <Message retry={report.refresh}>{report.error}</Message>}
    {report.loading && <Skeleton />}
    {data && <section className="panel page-stack">
      <div className="panel-heading"><div><h2>{data.title}</h2><small className="muted">{data.library}</small></div>
        <Link className="button secondary compact" to={'/media/' + data.id}>Abrir ficha</Link></div>
      <div className="form-columns">
        <label>Temporada<select value={data.season} onChange={event => update('temporada', event.target.value)}>
          {data.seasons.map(value => <option value={value} key={value}>{value === 0 ? 'Especiales' : 'Temporada ' + value}</option>)}
        </select></label>
        <label>Comparar numeración con<select value={requested} onChange={event => update('referencia', event.target.value)}>
          <option value="local">Archivos locales</option>
          <option value="tmdb" disabled={!data.available.tmdb}>TMDB</option>
          <option value="tvmaze" disabled={!data.available.tvmaze}>TVmaze</option>
        </select></label>
      </div>
      {data.warning && <Message>{data.warning}</Message>}
      <div className="review-metrics">
        <div><strong>{data.indexed}</strong><span>Fichas indexadas</span></div>
        <div><strong>{data.covered}</strong><span>Números cubiertos</span></div>
        <div><strong>{data.source === 'local' ? data.gapGroups : data.missingTotal}</strong><span>{data.source === 'local' ? 'Tramos con huecos' : 'Emitidos sin archivo'}</span></div>
        <div><strong>{data.issueTotal}</strong><span>Incidencias de numeración</span></div>
      </div>
      {data.source === 'local' && <p className="muted">Los huecos locales indican saltos en la numeración. Pueden deberse al orden de la edición o a episodios que falten.</p>}
      {data.source !== 'local' && <p className="muted">{providers[data.source]} · {data.expected} episodios con fecha de emisión hasta hoy.</p>}
      {data.gaps.length > 0 && <div><h3>Huecos de numeración</h3><div className="button-row">
        {data.gaps.map(gap => <span className="source-chip" key={gap.first}>{gap.first === gap.last ? 'E' + gap.first : 'E' + gap.first + '–E' + gap.last}</span>)}
      </div></div>}
      {data.missing.length > 0 && <div><h3>Episodios que faltan</h3><ul className="review-problems">{data.missing.map(item =>
        <li key={item.number}><strong>E{item.number} · {item.title}</strong><small>{item.date}</small></li>)}</ul></div>}
      {data.issues.length > 0 && <div><h3>Revisar numeración</h3><div className="review-list">{data.issues.map((item, index) => <article className="review-row" key={index}>
        <div><strong>{item.title}</strong><small>{issues[item.kind]} · {item.description}</small></div>
        <div className="button-row">{item.ids.map((id, number) => <Link className="button secondary compact" key={id} to={'/media/' + id}>
          {item.ids.length > 1 ? 'Ficha ' + (number + 1) : 'Abrir episodio'}</Link>)}</div>
      </article>)}</div></div>}
      {!data.gaps.length && !data.missingTotal && !data.issueTotal && <p role="status">Sin incidencias detectadas en esta temporada.</p>}
    </section>}
  </div>;
}
