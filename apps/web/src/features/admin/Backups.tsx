import { Archive, Download, HardDriveDownload, ScanSearch } from 'lucide-react';
import { useState } from 'react';
import { Empty, Message, Skeleton } from '../../components/ui';
import { api, errorText, useResource } from '../../lib/api';
import { bytes } from '../../lib/format';

type Backup = { name: string; bytes: number; createdAt: string };
type RestorePreview = { createdAt: string; libraryCount: number; mediaCount: number; activityCount: number; settingsCount: number; images: number;
  users: { username: string; name: string; role: string; active: number }[] };
type RestoreState = { pending: { file: string } | null; result: { ok: boolean; file?: string; recovery?: string } | null };
const time = new Intl.DateTimeFormat('es-ES', { dateStyle: 'long', timeStyle: 'short' });

export function Backups() {
  const resource = useResource<Backup[]>('/api/admin/backups');
  const restore = useResource<RestoreState>('/api/admin/backups/restore/status');
  const [preview, setPreview] = useState<{ file: Backup; data: RestorePreview }>();
  const [checking, setChecking] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function create() {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api('/api/admin/backups', { method: 'POST' });
      setNotice('Copia guardada. Ya puedes descargarla.');
      resource.refresh();
    } catch (error) { setError(errorText(error)); }
    finally { setBusy(false); }
  }

  async function verify(file: Backup) {
    setError('');
    setChecking(true);
    setConfirmed(false);
    setPreview(undefined);
    try { setPreview({ file, data: await api<RestorePreview>('/api/admin/backups/' + encodeURIComponent(file.name) + '/preview') }); }
    catch (error) { setError(errorText(error)); }
    finally { setChecking(false); }
  }
  async function schedule() {
    if (!preview || !confirmed) return;
    setChecking(true);
    setError('');
    try {
      await api('/api/admin/backups/' + encodeURIComponent(preview.file.name) + '/restore', { method: 'POST', body: { confirmed: true } });
      setPreview(undefined);
      restore.refresh();
    } catch (error) { setError(errorText(error)); }
    finally { setChecking(false); }
  }
  async function cancel() {
    try { await api('/api/admin/backups/restore/status', { method: 'DELETE' }); restore.refresh(); }
    catch (error) { setError(errorText(error)); }
  }
  return <div className="page-stack">
    <section className="panel">
      <div className="panel-heading"><h2><Archive size={19} /> Copias de seguridad</h2>
        <button className="button primary" disabled={busy} onClick={() => void create()}><HardDriveDownload size={17} /> {busy ? 'Preparando copia…' : 'Crear copia'}</button></div>
      <p>Guarda las cuentas, el progreso, la configuración del servidor y las imágenes elegidas a mano. La copia contiene datos de acceso. Guárdala en una ubicación privada.</p>
      {restore.data?.pending && <div className="confirm-box">
        <p>Restauración preparada. Usa «Reiniciar servidor» en el menú de NovaStream para aplicarla.</p>
        <button className="button secondary" onClick={() => void cancel()}>Cancelar restauración</button>
      </div>}
      {!restore.data?.pending && restore.data?.result && <p role="status">{restore.data.result.ok
        ? 'La restauración se aplicó. Hay una copia de los datos anteriores.' : 'La restauración no se aplicó. Puedes volver a verificar la copia.'}</p>}
      {notice && <p className="success-text" role="status">{notice}</p>}
      {(error || resource.error) && <Message retry={resource.refresh}>{error || resource.error}</Message>}
    </section>
    {preview && <section className="panel" aria-labelledby="restore-preview-heading">
      <h2 id="restore-preview-heading">Contenido verificado de la copia</h2>
      <p>{time.format(new Date(preview.data.createdAt))} · {preview.data.libraryCount} bibliotecas · {preview.data.mediaCount} fichas</p>
      <p>{preview.data.activityCount} registros de actividad · {preview.data.settingsCount} ajustes y preferencias · {preview.data.images} imágenes personalizadas</p>
      <ul>{preview.data.users.map(person => <li key={person.username}>{person.name} (@{person.username}){!person.active && ' · Cuenta desactivada'}</li>)}</ul>
      <label className="checkbox"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />
        Sustituir las cuentas, el historial y los ajustes por los de esta copia al reiniciar
      </label>
      <div className="button-row"><button disabled={checking || !confirmed || !!restore.data?.pending} className="button danger" onClick={() => void schedule()}>Preparar restauración</button>
        <button className="button secondary" onClick={() => setPreview(undefined)}>Cerrar vista previa</button></div>
    </section>}
    <section className="panel" aria-label="Copias disponibles">
      {resource.loading && <Skeleton />}
      {resource.data?.length === 0 && <Empty icon={Archive} title="Aún no hay copias" />}
      <div className="admin-list">{resource.data?.map(file => <article className="admin-item" key={file.name}>
        <Archive size={20} /><div className="admin-item-main"><strong>{time.format(new Date(file.createdAt))}</strong><small>{bytes(file.bytes)}</small></div>
        <button className="button secondary compact" disabled={checking} onClick={() => void verify(file)}><ScanSearch size={16} /> {checking ? 'Verificando…' : 'Verificar copia'}</button>
        <a className="button secondary compact" href={'/api/admin/backups/' + encodeURIComponent(file.name)} download><Download size={16} /> Descargar</a>
      </article>)}</div>
    </section>
  </div>;
}
