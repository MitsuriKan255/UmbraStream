import { ArrowUpRight, Check, CircleAlert, Database, Download, Images, LibraryBig, ListOrdered, Server, Wifi } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import type { ImdbStatus, VideoPolicy, VideoSupport } from '../../../../../packages/shared';
import { Transcoding } from './Transcoding';
import { Message, Skeleton } from '../../components/ui';
import { api, errorText, useResource } from '../../lib/api';

interface Settings {
  serverName: string;
  tmdbConfigured: boolean; fanartConfigured: boolean; fanartPersonalConfigured: boolean; anilistEnabled: boolean; musicbrainzContact: string; scanIntervalMinutes: number;
  video: VideoPolicy; videoSupport: VideoSupport; tvmazeEnabled: boolean; metadataPriority: 'local' | 'provider';
  artworkPriority: 'local' | 'provider'; imdbEnabled: boolean;
  ffmpeg: boolean; ffprobe: boolean; transcodeConcurrency: number; transcodeCacheGb: number;
  network: { managed: boolean; enabled: boolean; addresses: { url: string; label: string }[] };
}

function NetworkAccess({ network, save }: { network: Settings['network']; save: (enabled: boolean) => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');
  async function toggle(enabled: boolean) {
    setBusy(true);
    setFailed('');
    try { await save(enabled); }
    catch (error) { setFailed(errorText(error)); }
    finally { setBusy(false); }
  }
  return <section className="panel"><div className="panel-heading"><h2><Wifi size={19} /> Acceso desde la red local</h2></div>
    {network.managed ? <div className="form-stack">
      <label className="checkbox"><input type="checkbox" checked={network.enabled} disabled={busy} onChange={event => void toggle(event.target.checked)} />
        Permitir que otros dispositivos de mi red se conecten a UmbraStream</label>
      <small>Incluye la red de casa y redes privadas como Tailscale. Las conexiones desde internet se rechazan siempre. La cuenta de administrador solo se crea desde este equipo.</small>
      {network.enabled && (network.addresses.length
        ? <div><p>Desde otro dispositivo, abre una de estas direcciones:</p><ul>{network.addresses.map(address => <li key={address.url}><code>{address.url}</code> · {address.label}</li>)}</ul>
          <small>Si el sistema pregunta si permites conexiones entrantes para UmbraStream o Node.js, acéptalo para redes privadas.</small></div>
        : <p>Este equipo no está conectado ahora mismo a ninguna red local.</p>)}
      {failed && <Message>{failed}</Message>}
    </div> : <p>En esta instalación la dirección de escucha se configura con <code>HOST</code> en el archivo <code>.env</code>. Usa <code>0.0.0.0</code> para aceptar conexiones de la red.</p>}
  </section>;
}

function ImdbIndex() {
  const { data, error, refresh } = useResource<ImdbStatus>('/api/admin/imdb', 4000);
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState('');
  async function download() {
    setSending(true);
    setFailed('');
    try { await api('/api/admin/imdb', { method: 'POST' }); refresh(); }
    catch (error) { setFailed(errorText(error)); }
    finally { setSending(false); }
  }
  const problem = failed || error || data?.error;
  return <div className="settings-imdb-index">
    <div><strong>Catálogo local de IMDb</strong><p>{data?.importing ? 'Descargando y preparando los datos oficiales…' : data?.ready && data.updatedAt
      ? 'Disponible sin conexión. Actualizado el ' + new Intl.DateTimeFormat('es', { dateStyle: 'medium' }).format(new Date(data.updatedAt)) + '.'
      : 'Importa títulos, años, géneros y puntuaciones para utilizarlos sin clave ni conexión.'}</p></div>
    <button className="button secondary" type="button" disabled={!data || sending || data.importing} onClick={() => void download()}><Download size={17} />
      {data?.importing ? 'Importando…' : data?.ready ? 'Actualizar catálogo IMDb' : 'Descargar catálogo IMDb'}</button>
    {problem && <Message>{problem}</Message>}
  </div>;
}

export function ServerSettings({ section }: { section: 'general' | 'playback' | 'catalog' | 'metadata' | 'system' }) {
  const resource = useResource<Settings>('/api/admin/settings');
  const [saved, setSaved] = useState<Settings>();
  const [clear, setClear] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ message: string; failed?: boolean }>();
  const data = saved ?? resource.data;
  if (!data) return resource.loading ? <Skeleton /> : <Message retry={resource.refresh}>{resource.error}</Message>;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const token = String(fields.get('token') ?? '').trim();
    const fanart = String(fields.get('fanart') ?? '').trim();
    const fanartPersonal = String(fields.get('fanartPersonal') ?? '').trim();
    setBusy(true);
    setResult(undefined);
    try {
      const body = section === 'general' ? { serverName: fields.get('serverName') }
        : section === 'catalog' ? { scanIntervalMinutes: Number(fields.get('interval')) } : {
        ...(clear ? { tmdbToken: '' } : token ? { tmdbToken: token } : {}),
        ...(fields.has('clearFanart') ? { fanartKey: '' } : fanart ? { fanartKey: fanart } : {}),
        ...(fields.has('clearFanartPersonal') ? { fanartPersonalKey: '' } : fanartPersonal ? { fanartPersonalKey: fanartPersonal } : {}),
        musicbrainzContact: fields.get('contact'),
        tvmazeEnabled: fields.has('tvmaze'), anilistEnabled: fields.has('anilist'), imdbEnabled: fields.has('imdb'),
        metadataPriority: fields.get('priority'), artworkPriority: fields.get('artworkPriority')
      };
      const updated = await api<Settings>('/api/admin/settings', { method: 'PATCH', body });
      setSaved(updated);
      for (const name of ['token', 'fanart', 'fanartPersonal']) {
        const field = form.elements.namedItem(name);
        if (field instanceof HTMLInputElement) field.value = '';
      }
      for (const name of ['clearFanart', 'clearFanartPersonal']) {
        const remove = form.elements.namedItem(name);
        if (remove instanceof HTMLInputElement) remove.checked = false;
      }
      if (section === 'metadata') setClear(false);
      setResult({ message: section === 'catalog' ? 'Escaneo automático guardado.' : section === 'general' ? 'Nombre del servidor guardado.' : 'Metadatos guardados.' });
    } catch (error) { setResult({ message: errorText(error), failed: true }); }
    finally { setBusy(false); }
  }

  const feedback = result && (result.failed
    ? <Message>{result.message}</Message>
    : <span className="success-text" role="status"><Check size={17} /> {result.message}</span>);

  return <div className="page-stack settings-page">
    {section === 'general' && <section className="panel"><h2>Identidad del servidor</h2>
      <form className="form-stack" onSubmit={submit}>
        <label>Nombre del servidor<input name="serverName" aria-describedby="server-name-help" defaultValue={data.serverName} required maxLength={80} /></label>
        <small id="server-name-help">Se muestra en el panel de administración.</small>
        <div className="button-row"><button className="button primary" disabled={busy}>Guardar nombre del servidor</button>{feedback}</div>
      </form>
    </section>}
    {section === 'general' && <NetworkAccess network={data.network} save={async lanAccess => {
      setSaved(await api<Settings>('/api/admin/settings', { method: 'PATCH', body: { lanAccess } }));
    }} />}
    {section === 'playback' && <Transcoding policy={data.video} support={data.videoSupport} save={async video => {
      const settings = await api<Settings>('/api/admin/settings', { method: 'PATCH', body: video });
      setSaved(settings);
    }} />}
    {section === 'catalog' && <section className="panel">
      <div className="panel-heading"><h2><LibraryBig size={19} /> Catálogo y escaneo</h2></div>
      <form className="form-stack" onSubmit={submit}>
        <label>Escaneo incremental (minutos)
          <input name="interval" type="number" min={0} max={10080} list="scan-intervals" required defaultValue={data.scanIntervalMinutes} />
          <datalist id="scan-intervals"><option value="0" /><option value="15" /><option value="60" /><option value="360" /><option value="1440" /></datalist>
          <small>Usa 0 para escanear solo a petición.</small>
        </label>
        <div className="button-row"><button className="button primary" disabled={busy}>{busy ? 'Guardando…' : 'Guardar escaneo'}</button>{feedback}</div>
      </form>
      <div className="settings-catalog-note">
        <div><strong>Duplicados</strong><p>El escaneo agrupa las fichas coincidentes y conserva los archivos y la actividad. También puedes revisar una biblioteca en cualquier momento.</p></div>
        <Link to="/admin/bibliotecas" className="button secondary">Gestionar bibliotecas <ArrowUpRight size={16} /></Link>
      </div>
    </section>}
    {section === 'metadata' && <section className="panel"><div className="panel-heading"><h2><Database size={19} /> Proveedores de metadatos</h2></div>
      <form className="form-stack" onSubmit={submit}>
        <div className="metadata-order-grid">
          <div><h3><ListOrdered size={17} /> Metadatos generales</h3><ol><li>TMDB</li><li>IMDb</li><li>AniList</li><li>TVmaze y NFO</li></ol></div>
          <div><h3><Images size={17} /> Imágenes</h3><ol><li>TMDB</li><li>AniList</li><li>Fanart.tv</li><li>TVmaze y carpeta</li></ol></div>
        </div>
        <div className="form-columns">
          <label>Prioridad del texto local<select name="priority" defaultValue={data.metadataPriority}><option value="provider">Proveedores primero</option><option value="local">NFO primero</option></select></label>
          <label>Prioridad de las imágenes locales<select name="artworkPriority" defaultValue={data.artworkPriority}><option value="provider">Proveedores primero</option><option value="local">Carpeta primero</option></select></label>
        </div>
        <small>Cada fuente completa los campos que faltan. Para aplicar cambios a fichas existentes, ejecuta un escaneo incremental de la biblioteca.</small>
        <label>Token de lectura de TMDB<input name="token" type="password" autoComplete="new-password" maxLength={1024} disabled={clear} placeholder={data.tmdbConfigured ? 'Token configurado' : 'Sin configurar'} />
          <small>Para películas, series y arte. <a className="section-link" href="https://developer.themoviedb.org/docs/getting-started" target="_blank" rel="noreferrer">Obtener un token</a></small></label>
        {data.tmdbConfigured && <label className="checkbox"><input type="checkbox" checked={clear} onChange={e => setClear(e.target.checked)} /> Quitar el token guardado</label>}
        <ImdbIndex />
        <label className="checkbox"><input type="checkbox" name="imdb" defaultChecked={data.imdbEnabled} /> Usar el catálogo local de IMDb</label>
        <label className="checkbox"><input type="checkbox" name="anilist" defaultChecked={data.anilistEnabled} /> Consultar AniList para anime sin clave personal</label>
        <label className="checkbox"><input type="checkbox" name="tvmaze" defaultChecked={data.tvmazeEnabled} /> Completar series y episodios con TVmaze</label>
        <label>Clave de proyecto de Fanart.tv<input name="fanart" type="password" autoComplete="new-password" maxLength={128} placeholder={data.fanartConfigured ? 'Clave configurada' : 'Sin configurar'} />
          <small>Descarga logotipos, fondos, portadas, miniaturas y banners. <a className="section-link" href="https://fanart.tv/get-an-api-key/" target="_blank" rel="noreferrer">Obtener una clave</a></small></label>
        {data.fanartConfigured && <label className="checkbox"><input name="clearFanart" type="checkbox" /> Quitar la clave guardada de Fanart.tv</label>}
        <label>Clave personal de Fanart.tv<input name="fanartPersonal" type="password" autoComplete="new-password" maxLength={128}
          placeholder={data.fanartPersonalConfigured ? 'Clave configurada' : 'Sin configurar'} /><small>Puedes usarla sola o junto con una clave de proyecto.</small></label>
        {data.fanartPersonalConfigured && <label className="checkbox"><input name="clearFanartPersonal" type="checkbox" /> Quitar la clave personal guardada</label>}
        <label>Contacto para MusicBrainz<input name="contact" maxLength={180} defaultValue={data.musicbrainzContact} placeholder="Correo o URL de contacto" /></label>
        <div className="button-row"><button className="button primary" disabled={busy}>{busy ? 'Guardando…' : 'Guardar metadatos'}</button>{feedback}</div>
      </form>
    </section>}
    {section === 'system' && <section className="panel"><div className="panel-heading"><h2><Server size={18} /> Estado multimedia</h2></div>
      <div className="settings-checks">
        {[['FFmpeg', data.ffmpeg], ['FFprobe', data.ffprobe]].map(([name, active]) => <span key={String(name)}>{active ? <Check size={17} /> : <CircleAlert size={17} />} {name} {active ? 'disponible' : 'no disponible'}</span>)}
        <span>{data.transcodeConcurrency} transcodificaciones simultáneas</span><span>{data.transcodeCacheGb} GB de caché HLS</span>
      </div>
    </section>}
    {section === 'metadata' && <section className="panel credits"><h2>Créditos</h2>
      <p>UmbraStream usa TMDB para enriquecer los metadatos de películas y series. This product uses the TMDB API but is not endorsed or certified by TMDB.</p>
      <p>Information courtesy of <a className="section-link" href="https://www.imdb.com/" target="_blank" rel="noreferrer">IMDb</a> (https://www.imdb.com). Used with permission.</p>
      <p>Los datos de series de <a className="section-link" href="https://www.tvmaze.com/api" target="_blank" rel="noreferrer">TVmaze</a> se ofrecen bajo CC BY-SA.</p>
      <p>Los metadatos musicales y las carátulas pueden proceder de MusicBrainz y Cover Art Archive.</p>
    </section>}
  </div>;
}
