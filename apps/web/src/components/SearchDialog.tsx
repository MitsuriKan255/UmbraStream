import { ArrowRight, X } from 'lucide-react';
import { useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import type { SearchKind, SearchResults } from '../../../../packages/shared';
import { Art, Message } from './ui';
import { NovaIcon } from './NovaIcon';
import { useDebouncedValue, useResource } from '../lib/api';
import { mediaLabels } from '../lib/format';

const filters = [['', 'Todo'], ['show', 'Series'], ['movie', 'Películas']] as const;

function Highlight({ title, query }: { title: string; query: string }) {
  const position = title.toLowerCase().indexOf(query.toLowerCase());
  if (position < 0) return title;
  return <>{title.slice(0, position)}<mark>{title.slice(position, position + query.length)}</mark>{title.slice(position + query.length)}</>;
}

export function SearchDialog({ open, close }: { open: boolean; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState('');
  const [kind, setKind] = useState<SearchKind | ''>('');
  const [cursor, setCursor] = useState(-1);
  const term = text.trim();
  const query = useDebouncedValue(term, 150);
  const navigate = useNavigate();
  const searchParams = new URLSearchParams({ q: term });
  if (kind) searchParams.set('kind', kind);
  const ready = open && term && term === query;
  const resource = useResource<SearchResults>(ready ? '/api/search?' + searchParams : null);
  const hits = resource.data?.items ?? [];
  const selected = Math.min(cursor, hits.length - 1);
  const pending = Boolean(term && (!ready || resource.loading));

  useLayoutEffect(() => {
    const node = dialog.current;
    if (open && !node?.open) {
      node?.showModal();
      input.current?.focus();
    } else if (!open) {
      if (node?.open) node.close();
      setText('');
      setKind('');
      setCursor(-1);
    }
  }, [open]);

  function dismiss() {
    close();
  }

  function go(id?: string) {
    if (!term) return;
    dismiss();
    navigate(id ? '/media/' + id : '/explorar?' + searchParams);
  }

  function step(event: KeyboardEvent<HTMLInputElement>) {
    if (!hits.length || !['ArrowDown', 'ArrowUp'].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === 'ArrowDown' ? (selected + 1) % hits.length : (selected <= 0 ? hits.length - 1 : selected - 1);
    setCursor(next);
    document.getElementById('command-result-' + next)?.scrollIntoView({ block: 'nearest' });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    go(hits[selected]?.id);
  }

  return <dialog ref={dialog} className="search-dialog" aria-label="Buscar en tu colección" onCancel={event => { event.preventDefault(); dismiss(); }}
    onClick={event => { if (event.target === event.currentTarget) dismiss(); }}>
    <div className="command-panel">
      <form className="command-input" onSubmit={submit}>
        <NovaIcon name="search" size={24} />
        <input ref={input} placeholder="Buscar series o películas" value={text} maxLength={120} role="combobox"
          aria-label="Buscar contenido" aria-expanded={hits.length > 0} aria-controls={hits.length ? 'command-results' : undefined}
          aria-activedescendant={selected >= 0 ? 'command-result-' + selected : undefined} autoComplete="off"
          onKeyDown={step} onChange={event => { setText(event.target.value); setCursor(-1); }} />
        <button type="button" className="command-escape icon-button" onClick={dismiss} aria-label="Cerrar búsqueda"><X size={19} /></button>
      </form>
      <div className="command-toolbar">
        <div className="command-filters" role="group" aria-label="Tipo de contenido">
          {filters.map(([value, label]) => <button type="button" key={value} aria-pressed={kind === value}
            onClick={() => { setKind(value); setCursor(-1); input.current?.focus(); }}>{label}</button>)}
        </div>
        {resource.data && <small role="status">{resource.data.total} {resource.data.total === 1 ? 'título' : 'títulos'}</small>}
      </div>
      <div className="command-results" aria-busy={pending}>
        {resource.error && <Message retry={resource.refresh}>{resource.error}</Message>}
        {pending && <p role="status">Buscando títulos…</p>}
        {resource.data && !hits.length && <p role="status">No hay títulos que coincidan.</p>}
        {hits.length > 0 && <div id="command-results" role="listbox" aria-label="Coincidencias">
          {hits.map((item, index) => <button type="button" role="option" tabIndex={-1} aria-selected={index === selected} id={'command-result-' + index}
            key={item.id} onPointerEnter={event => { if (event.pointerType === 'mouse') setCursor(index); }} onClick={() => go(item.id)}>
            <Art src={item.artwork} kind={item.kind} /><span><strong><Highlight title={item.title} query={query} /></strong>
              <small>{[mediaLabels[item.kind], item.year].filter(Boolean).join(' · ')}</small></span><ArrowRight size={17} />
          </button>)}
        </div>}
      </div>
      <div className="command-footer"><span><kbd>↑</kbd> <kbd>↓</kbd> Elegir <kbd>↵</kbd> Abrir</span>
        <button type="button" disabled={!term} onClick={() => go()}>Ver resultados <ArrowRight size={16} /></button></div>
    </div>
  </dialog>;
}
