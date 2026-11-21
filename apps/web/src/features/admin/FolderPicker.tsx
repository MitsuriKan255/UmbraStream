import { ArrowUp, ChevronRight, Folder, FolderOpen, HardDrive, Search, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { FolderListing } from '../../../../../packages/shared';
import { Message } from '../../components/ui';
import { useDebouncedValue, useResource } from '../../lib/api';

export function FolderPicker({ initial, added, dismiss, select }: {
  initial: string; added: string[]; dismiss: () => void; select: (path: string) => void;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  const [path, setPath] = useState(initial);
  const [filter, setFilter] = useState('');
  const term = useDebouncedValue(filter, 220);
  const params = new URLSearchParams({ ...(path ? { path } : {}), ...(path && term ? { filter: term } : {}) });
  const { data, error, loading } = useResource<FolderListing>('/api/admin/folders?' + params);

  useEffect(() => { modal.current?.showModal(); }, []);
  const open = (next: string) => { setFilter(''); setPath(next); };
  const location = data?.path ?? path;
  const alreadyAdded = added.includes(location);

  return createPortal(<dialog className="folder-dialog" ref={modal} aria-labelledby="folder-picker-title"
    onCancel={event => { event.preventDefault(); dismiss(); }}>
    <div className="folder-dialog-inner">
      <header className="folder-dialog-header">
        <span className="library-section-icon"><FolderOpen size={22} /></span>
        <div><h3 id="folder-picker-title">Elegir carpeta</h3><p>Explora las carpetas del servidor de UmbraStream.</p></div>
        <button type="button" className="icon-button" onClick={dismiss} aria-label="Cerrar explorador"><X size={20} /></button>
      </header>
      <div className="folder-location">
        <button type="button" className="button secondary compact" onClick={() => open(data?.parent ?? '')} disabled={!path}>
          <ArrowUp size={15} /> {data?.parent ? 'Subir' : 'Ubicaciones'}
        </button>
        <span title={location || undefined}>{location || 'Ubicaciones del servidor'}</span>
      </div>
      {path && <label className="folder-filter"><Search size={17} /><input type="search" aria-label="Filtrar subcarpetas"
        placeholder="Filtrar subcarpetas" value={filter} onChange={event => setFilter(event.target.value)} /></label>}
      <div className="folder-list" aria-busy={loading}>
        {loading && <p className="muted" role="status">Cargando carpetas…</p>}
        {error && <Message>{error}</Message>}
        {data?.entries.map(entry => <button key={entry.path} type="button" className="folder-entry" onClick={() => open(entry.path)}>
          {path ? <Folder size={18} /> : <HardDrive size={18} />} <span>{entry.name}</span> <ChevronRight size={16} />
        </button>)}
        {data && !data.entries.length && <p className="muted">{term ? 'No hay subcarpetas que coincidan.' : 'No hay subcarpetas visibles.'}</p>}
        {data?.truncated && <p className="muted">Se muestran hasta 500 carpetas. Usa el filtro para buscar otra.</p>}
      </div>
      <footer className="library-editor-footer">
        {alreadyAdded && <small>Esta carpeta ya está añadida.</small>}
        <button type="button" className="button secondary" onClick={dismiss}>Cancelar</button>
        <button type="button" className="button primary" disabled={!data?.selectable || alreadyAdded}
          onClick={() => { if (data?.path) select(data.path); }}>Añadir esta carpeta</button>
      </footer>
    </div>
  </dialog>, document.body);
}
