import { Download, Film, Images } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { MediaWork, Playback } from '../../../../../packages/shared';
import { Message } from '../../components/ui';
import { api, errorText, useResource } from '../../lib/api';
import { bytes } from '../../lib/format';
import type { PlayOptions } from '../player/options';

const accountKey = 'nova:offline:account';
const metaKey = (id: string) => 'nova:offline:item:' + id;
const specKey = (id: string) => 'nova:offline:spec:' + id;
type Spec = { url?: string; label?: string; audio?: string; captions?: string; duration: number; art?: string };
export function offlineSupported() { return window.isSecureContext && typeof navigator.storage?.getDirectory === 'function' && 'serviceWorker' in navigator; }
export function rememberOfflineAccount(id?: string) {
  try {
    if (id) localStorage.setItem(accountKey, id);
    else localStorage.removeItem(accountKey);
  } catch { /* Browser storage may be disabled. */ }
}
export async function syncOfflineProgress(account: string) {
  try {
    for (const key of Object.keys(localStorage).filter(key => key.startsWith('nova:offline:item:'))) {
      const row = JSON.parse(localStorage.getItem(key) ?? 'null');
      if (!row || row.owner !== account || row.synced) continue;
      await api('/api/me/progress/' + row.mediaId, { method: 'PUT', body: { version: row.sourceId, position: row.position,
        duration: row.duration, recordedAt: row.savedAt, completed: Boolean(row.completed) } });
      const current = JSON.parse(localStorage.getItem(key) ?? 'null');
      if (current?.savedAt === row.savedAt) localStorage.setItem(key, JSON.stringify({ ...current, synced: true }));
    }
  } catch { /* Keep local progress for the next connection. */ }
}
export async function saveOffline(work: MediaWork, account: string) {
  if (!offlineSupported()) throw new Error('Las descargas requieren localhost o HTTPS y almacenamiento local del navegador.');
  await navigator.serviceWorker.register('/offline-worker.js');
  await navigator.serviceWorker.ready;
  const settings = await navigator.storage.estimate();
  if (work.size && settings.quota && settings.quota - (settings.usage ?? 0) < work.size * 1.05) throw new Error('Falta espacio para guardar este vídeo en el navegador.');
  const root = await navigator.storage.getDirectory();
  const directory = await root.getDirectoryHandle('novastream-downloads', { create: true });
  const spec = JSON.parse(localStorage.getItem(specKey(work.id)) ?? '{}') as Partial<Spec>;
  const main = work.id + '.mp4';
  const captions = work.id + '.vtt';
  const handle = await directory.getFileHandle(main, { create: true });
  try {
    const response = await fetch('/api/playback/' + work.mediaId + '/file?version=' + work.id);
    if (!response.ok || !response.body) throw new Error('La copia preparada no está disponible en el servidor.');
    await response.body.pipeTo(await handle.createWritable());
    if (work.size && (await handle.getFile()).size !== work.size) throw new Error('La descarga quedó incompleta.');
    if (spec.url) {
      const response = await fetch(spec.url);
      if (!response.ok || !response.body) throw new Error('No se pudo guardar el subtítulo elegido.');
      const text = await directory.getFileHandle(captions, { create: true });
      await response.body.pipeTo(await text.createWritable());
    }
    localStorage.setItem(metaKey(work.id), JSON.stringify({ id: work.id, mediaId: work.mediaId, title: work.title,
      owner: account, sourceId: work.sourceId, duration: spec.duration ?? 0, audio: spec.audio, caption: spec.label ?? spec.captions,
      hasCaption: !!spec.url, position: 0, savedAt: Date.now(), synced: true }));
    rememberOfflineAccount(account);
    void navigator.storage.persist?.().catch(() => false);
  } catch (error) {
    await directory.removeEntry(main).catch(() => undefined);
    await directory.removeEntry(captions).catch(() => undefined);
    throw error;
  }
}

type WorkList = { tasks: MediaWork[]; autoPreview: boolean; spaceLimit?: number };

export function WorkPanel({ admin, account }: { admin?: boolean; account: string }) {
  const work = useResource<WorkList>('/api/me/work', 4000);
  const [busy, setBusy] = useState('');
  const [issue, setIssue] = useState('');
  const tasks = work.data?.tasks.filter(row => admin ? row.kind !== 'offline' : row.kind === 'offline');
  const saved = (id: string) => {
    try { return Boolean(localStorage.getItem(metaKey(id))); } catch { return false; }
  };
  async function run(id: string, action: () => Promise<unknown>) {
    setIssue('');
    setBusy(id);
    try { await action(); work.refresh(); }
    catch (error) { setIssue(errorText(error)); }
    finally { setBusy(''); }
  }
  return <section className="panel page-stack">
    <div className="panel-heading"><h2>{admin ? 'Procesamiento en segundo plano' : 'Descargas'}</h2>
      {!admin && <a className="button secondary compact" href="/offline.html"><Download size={16} /> Abrir descargas guardadas</a>}</div>
    {admin && <label className="checkbox"><input type="checkbox" checked={work.data?.autoPreview ?? false} disabled={busy !== ''}
      onChange={event => { const enabled = event.target.checked; void run('auto', () => api('/api/admin/work/previews', { method: 'PUT', body: { enabled } })); }} />
      Preparar previsualizaciones de vídeos recientes cuando el servidor esté ocioso</label>}
    {admin && work.data?.spaceLimit !== undefined && <form className="button-row" onSubmit={event => {
      event.preventDefault();
      const gigabytes = Number(new FormData(event.currentTarget).get('gigabytes'));
      void run('budget', () => api('/api/admin/work/storage', { method: 'PUT', body: { gigabytes } }));
    }}>
      <label>Espacio para copias (GiB)<input type="number" required name="gigabytes" defaultValue={work.data.spaceLimit} min={1} max={500} /></label>
      <button className="button secondary compact" disabled={!!busy}>Guardar límite</button>
    </form>}
    {!admin && <p>Elige el audio y los subtítulos desde la pantalla previa a la reproducción y pulsa «Preparar descarga».</p>}
    {(issue || work.error) && <Message retry={work.refresh}>{issue || work.error}</Message>}
    {tasks?.length === 0 && <p>{admin ? 'Sin tareas. Puedes preparar una copia o previsualizaciones desde la ficha de un vídeo.' : 'Sin descargas en preparación.'}</p>}
    <div className="admin-list">{tasks?.map(row => <article className="admin-item" key={row.id}>
      {row.kind === 'preview' ? <Images size={19} /> : <Film size={19} />}
      <div className="admin-item-main"><Link to={'/media/' + row.mediaId}><strong>{row.title}</strong></Link>
        <small>{row.kind === 'preview' ? 'Previsualizaciones' : row.resolution + 'p SDR'} · {({
          queued: 'En cola', running: 'Preparando', ready: 'Preparado', failed: 'Con incidencias'
        })[row.state]}{row.size ? ' · ' + bytes(row.size) : ''}</small>
        {row.state === 'running' && row.total > 0 && <progress value={row.done} max={row.total} aria-label={'Avance de ' + row.title} />}
        {row.error && <small className="danger-text">{row.error}</small>}
      </div>
      <div className="admin-item-actions">{!admin && row.state === 'ready' && <button disabled={!!busy || saved(row.id)} className="button primary compact"
        onClick={() => void run(row.id, () => saveOffline(row, account))}>{busy === row.id ? 'Guardando…' : saved(row.id) ? 'Guardada en este dispositivo' : 'Guardar en este dispositivo'}</button>}
      {admin && row.kind === 'optimized' && row.state === 'ready' && <button type="button" aria-pressed={Boolean(row.pinned)} disabled={!!busy}
        className={'button compact ' + (row.pinned ? 'primary' : 'secondary')}
        onClick={() => void run(row.id, () => api('/api/admin/work/' + row.id + '/pin', { method: 'PUT', body: { pinned: !row.pinned } }))}>Conservar copia</button>}
      {row.state !== 'running' && <button disabled={!!busy || !!row.pinned} className="button secondary compact"
        onClick={() => void run(row.id, () => api('/api/me/work/' + row.id, { method: 'DELETE' }))}>Quitar tarea</button>}</div>
    </article>)}</div>
  </section>;
}

export function DownloadAction({ manifest, options, mediaId }: { manifest: Playback; options: PlayOptions; mediaId: string }) {
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState(720);
  const [queued, setQueued] = useState(false);
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState('');
  useEffect(() => { setQueued(false); }, [manifest.fileId, options.audio, options.subtitle]);
  async function prepare() {
    setIssue('');
    setBusy(true);
    try {
      const track = manifest.subtitles[options.subtitle];
      const result = await api<MediaWork>('/api/media/' + mediaId + '/work', { method: 'POST', body: {
        kind: 'offline', version: manifest.progressVersion ?? manifest.fileId, resolution: chosen,
        ...(options.audio >= 0 && !manifest.generated ? { audio: options.audio } : {}),
        ...(track?.bitmap !== undefined ? { subtitle: track.bitmap } : {})
      } });
      const audio = manifest.audio.find(track => track.index === options.audio);
      const spec: Spec = { duration: manifest.duration ?? 0, audio: audio?.label, captions: track?.label,
        ...(track && track.bitmap === undefined ? { url: track.src, label: track.label } : {}) };
      localStorage.setItem(specKey(result.id), JSON.stringify(spec));
      setQueued(true);
    } catch (error) { setIssue(errorText(error)); }
    finally { setBusy(false); }
  }
  if (!manifest.video || !offlineSupported()) return null;
  return <div className="form-stack">
    {!open ? <button className="button secondary compact" onClick={() => setOpen(true)}><Download size={16} /> Preparar descarga</button> :
      <div className="button-row"><label>Calidad de la descarga
        <select value={chosen} onChange={event => setChosen(Number(event.target.value))}><option value={720}>720p</option><option value={1080}>1080p</option></select>
      </label>
      <button className="button secondary" disabled={busy || queued} onClick={() => void prepare()}>{busy ? 'Preparando…' : 'Añadir a descargas'}</button>
      {queued && <Link className="section-link" to="/descargas">Ver descargas</Link>}</div>}
    {issue && <Message>{issue}</Message>}
  </div>;
}

export function MaintenanceActions({ id }: { id: string }) {
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  async function enqueue(kind: 'preview' | 'optimized', resolution: 720 | 1080) {
    setBusy(true);
    try {
      await api('/api/media/' + id + '/work', { method: 'POST', body: { kind, resolution } });
      setNotice('Tarea añadida. Se procesará cuando el servidor esté ocioso.');
    } catch (error) { setNotice(errorText(error)); }
    finally { setBusy(false); }
  }
  return <details className="playback-advanced">
    <summary>Preparación multimedia</summary>
    <div className="button-row">
      <button type="button" className="button secondary compact" disabled={busy} onClick={() => void enqueue('preview', 720)}>Preparar previsualizaciones</button>
      <button type="button" className="button secondary compact" disabled={busy} onClick={() => void enqueue('optimized', 720)}>Crear copia 720p SDR</button>
      <button type="button" className="button secondary compact" disabled={busy} onClick={() => void enqueue('optimized', 1080)}>Crear copia 1080p SDR</button>
      <Link to="/admin/procesamiento" className="section-link">Ver procesamiento</Link>
    </div>
    {notice && <p role="status">{notice}</p>}
  </details>;
}
