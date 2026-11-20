import { Check, ImagePlus, Images, RotateCcw, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { artworkKinds, type ArtworkKind, type ArtworkOptions, type ArtworkSource, type Media } from '../../../../../packages/shared';
import { Art, Message, Skeleton } from '../../components/ui';
import { api, errorText, useResource } from '../../lib/api';

const labels: Record<ArtworkKind, string> = { poster: 'Portada', logo: 'Logotipo', backdrop: 'Fondo', thumb: 'Miniatura', banner: 'Banner' };
const sources: Record<ArtworkSource, string> = { tmdb: 'TMDB', anilist: 'AniList', fanart: 'Fanart.tv', tvmaze: 'TVmaze', folder: 'Carpeta', upload: 'Imagen subida' };

function encode(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener('error', () => reject(new Error('No se pudo leer el archivo.')));
    reader.addEventListener('load', () => resolve(String(reader.result).split(',', 2)[1]));
    reader.readAsDataURL(file);
  });
}

export function ArtworkEditor({ item, close, refresh }: { item: Media; close: () => void; refresh: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<ArtworkKind>('poster');
  const [source, setSource] = useState<ArtworkSource | ''>('');
  const [allLanguages, setAllLanguages] = useState(false);
  const [active, setActive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ message: string; failed?: boolean }>();
  const base = '/api/media/' + item.id + '/artwork/' + kind;
  const query = '?languages=' + (allLanguages ? 'all' : 'preferred');
  const options = useResource<ArtworkOptions>(active ? base + '/options' + query : null);
  const current = { poster: item.artwork, logo: item.logo, backdrop: item.backdrop, thumb: item.thumb, banner: item.banner }[kind];
  const selected = options.data ? options.data.selected : item.artSelections?.[kind];
  const items = options.data?.items.filter(option => !source || option.source === source) ?? [];

  useEffect(() => { dialog.current?.showModal(); }, []);

  async function apply(selection: { choice: string } | File | null) {
    setFeedback(undefined);
    if (selection instanceof File && selection.size > 8 * 1024 * 1024) {
      setFeedback({ message: 'El tamaño máximo es 8 MB.', failed: true });
      return;
    }
    setBusy(true);
    try {
      const body = selection instanceof File ? { image: await encode(selection) } : selection ?? undefined;
      await api(base + query, { method: selection ? 'PUT' : 'DELETE', body });
      setFeedback({ message: selection ? 'Imagen guardada.' : 'Selección automática restaurada.' });
      refresh();
      if (active) options.refresh();
    } catch (error) { setFeedback({ message: errorText(error), failed: true }); }
    finally { setBusy(false); }
  }

  return <dialog ref={dialog} className="artwork-dialog" aria-labelledby="artwork-editor-title" onCancel={event => {
    event.preventDefault(); if (!busy) close();
  }} onClick={event => { if (event.target === event.currentTarget && !busy) close(); }}>
    <div className="artwork-editor-body">
      <header className="artwork-editor-heading"><div><h2 id="artwork-editor-title">Editar imágenes</h2><p>{item.title}</p></div>
        <button className="icon-button" type="button" aria-label="Cerrar editor de imágenes" disabled={busy} onClick={close}><X size={20} /></button></header>
      <div className="artwork-editor-controls form-stack">
        <label>Tipo<select value={kind} disabled={busy} onChange={event => { setKind(event.target.value as ArtworkKind); setSource(''); setFeedback(undefined); }}>
          {artworkKinds.map(type => <option key={type} value={type}>{labels[type]}</option>)}</select></label>
        {active && <><label>Origen<select value={source} onChange={event => setSource(event.target.value as ArtworkSource | '')}>
          <option value="">Todos</option>{(['tmdb','anilist','fanart','tvmaze','folder'] as const).map(type => <option key={type} value={type}>{sources[type]}</option>)}
        </select></label><label className="checkbox"><input type="checkbox" checked={allLanguages} onChange={event => setAllLanguages(event.target.checked)} /> Todos los idiomas</label></>}
      </div>
      <div className="artwork-editor-current">
        {current && <Art className={'artwork-current-thumb current-' + kind} kind={item.kind} src={current} />}
        <div><strong>{labels[kind]} actual</strong><small>{selected ? sources[selected] : 'Selección automática'}</small></div>
        <div className="button-row">
          {!active && <button type="button" className="button primary" onClick={() => setActive(true)}><Images size={17} /> Buscar imágenes</button>}
          <button type="button" className="button secondary" disabled={busy} onClick={() => input.current?.click()}><ImagePlus size={17} /> Subir imagen</button>
          <button type="button" className="button plain" disabled={busy} onClick={() => void apply(null)}><RotateCcw size={16} /> Restaurar automática</button>
        </div>
        <input type="file" ref={input} hidden accept="image/jpeg,image/png,image/webp,image/gif,image/heif,image/avif" onChange={event => {
          const file = event.currentTarget.files?.[0];
          if (file) void apply(file);
          event.currentTarget.value = '';
        }} />
      </div>
      {feedback && (feedback.failed ? <Message>{feedback.message}</Message> : <p className="success-text" role="status"><Check size={17} /> {feedback.message}</p>)}
      {options.error && <Message retry={options.refresh}>{options.error}</Message>}
      {options.data?.warnings.map(warning => <small key={warning}>{warning}</small>)}
      {options.loading && <Skeleton />}
      {options.data && (items.length ? <div className={'artwork-options option-' + kind}>
        {items.map(option => <div key={option.id} className="artwork-option">
          <Art src={option.preview} kind={item.kind} />
          <div><strong>{sources[option.source]}</strong><small>{[option.name, option.width && option.height ? `${option.width} × ${option.height}` : '', option.language].filter(Boolean).join(' · ')}</small></div>
          <button type="button" className="button secondary" disabled={busy} onClick={() => void apply({ choice: option.id })}>Usar imagen</button>
        </div>)}
      </div> : <p className="muted">No hay imágenes disponibles para esta selección.</p>)}
    </div>
  </dialog>;
}
