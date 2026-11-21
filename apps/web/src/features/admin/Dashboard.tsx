import { Activity, ArrowUpRight, CircleAlert, Clapperboard, Cpu, Database, Film, HardDrive, Image, LibraryBig, Monitor, Music2, RefreshCw, Users } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { DashboardData, User } from '../../../../../packages/shared';
import { Empty, Message, Skeleton } from '../../components/ui';
import { api, errorText, useResource } from '../../lib/api';
import { bytes, clock, videoEngineLabel } from '../../lib/format';
import { videoNames } from '../player/options';

const tiles = [
  ['movie', 'Películas', Film], ['show', 'Series', Monitor], ['episode', 'Episodios', Clapperboard],
  ['track', 'Pistas de música', Music2], ['photo', 'Fotos', Image]
] as const;
const numbers = new Intl.NumberFormat('es-ES');
const timestamps = new Intl.DateTimeFormat('es-ES', { dateStyle: 'medium', timeStyle: 'short' });

function uptime(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  if (minutes < 1) return 'Menos de 1 min';
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  return [days ? days + ' d' : '', hours % 24 ? hours % 24 + ' h' : '', minutes % 60 ? minutes % 60 + ' min' : ''].filter(Boolean).join(' ');
}

export function Dashboard() {
  const status = useResource<DashboardData>('/api/admin/dashboard', 8000);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const data = status.data;
  if (!data) return status.loading ? <Skeleton /> : <Message retry={status.refresh}>{status.error}</Message>;
  const queued = data.jobs.filter(job => job.status === 'queued' || job.status === 'running');
  const storage = data.storage;
  const alerts = data.health.flatMap(library => {
    const roots = library.roots.filter(root => root.status !== 'online').map(root => ({
      id: library.id + root.path, title: library.name, detail: root.path + ' · ' + (root.status === 'timeout' ? 'Sin respuesta · catálogo protegido' : 'Carpeta no accesible · catálogo protegido'), to: '/admin/bibliotecas'
    }));
    const job = library.scan;
    if (job?.errors?.length) roots.push(...job.errors.map((issue, index) => ({
      id: job.id + '-' + index, title: 'Catálogo protegido · ' + library.name,
      detail: issue.file + ' · ' + issue.message, to: '/admin/tareas?job=' + job.id
    })));
    else if (job && (job.status === 'failed' || job.status === 'completed_with_errors')) roots.push({
      id: job.id, title: library.name, detail: job.errorCount ? job.errorCount + (job.errorCount === 1 ? ' incidencia de escaneo' : ' incidencias de escaneo') : 'Escaneo fallido',
      to: '/admin/tareas?job=' + job.id
    });
    return roots;
  });
  const usage = storage?.capacity ? Math.max(0, Math.min(100, (storage.capacity - storage.available) * 100 / storage.capacity)) : 0;

  async function scan() {
    setBusy(true);
    setNotice('');
    setError('');
    try {
      const { count } = await api<{ count: number }>('/api/libraries/scan', { method: 'POST' });
      setNotice(count === 1 ? '1 biblioteca en la cola.' : count + ' bibliotecas en la cola.');
      status.refresh();
    } catch (error) { setError(errorText(error)); }
    finally { setBusy(false); }
  }

  return <div className="page-stack dashboard">
    {status.error && <Message retry={status.refresh}>{status.error}</Message>}
    <section className="panel dashboard-hero">
      <div className="dashboard-server">
        <div className="dashboard-status"><span className="dashboard-online"><i /> Servidor en línea</span>
          {data.version && <span className="dashboard-version">Versión {data.version}</span>}</div>
        <h2>{data.name}</h2>
        <p>{uptime(data.uptime)} en funcionamiento</p>
        <div className="button-row">
          <button className="button primary" disabled={busy || !data.libraries} onClick={() => void scan()}><RefreshCw size={17} /> {busy ? 'Programando…' : 'Escanear todas'}</button>
          <Link className="button secondary" to="/admin/bibliotecas"><LibraryBig size={17} /> Bibliotecas</Link>
        </div>
        {notice && <span className="success-text" role="status">{notice}</span>}
        {error && <Message>{error}</Message>}
      </div>
      <div className="dashboard-glance">
        <Link to="/admin/bibliotecas"><span>Bibliotecas</span><strong>{numbers.format(data.libraries)}</strong></Link>
        <Link to="/admin/usuarios"><span>Cuentas activas</span><strong>{numbers.format(data.users)}</strong></Link>
        <Link to="/admin/sesiones"><span>Sesiones vigentes</span><strong>{numbers.format(data.sessions)}</strong></Link>
      </div>
    </section>

    <section className="dashboard-counts" aria-label="Contenido indexado">
      {tiles.map(([key, label, Icon]) => <div className="dashboard-stat" key={key}><Icon size={19} />
        <strong>{numbers.format(data.counts[key] ?? 0)}</strong><span>{label}</span></div>)}
    </section>

    {!!alerts.length && <section className="panel dashboard-alerts">
      <div className="panel-heading"><h2><CircleAlert size={19} /> Incidencias de biblioteca</h2><span>{alerts.length}</span></div>
      <div>{alerts.map(alert => <Link className="dashboard-alert" key={alert.id} to={alert.to}>
        <span><strong>{alert.title}</strong><small>{alert.detail}</small></span><ArrowUpRight size={18} />
      </Link>)}</div>
    </section>}

    <section className="panel dashboard-encoding" aria-labelledby="dashboard-playing-heading">
      <div className="panel-heading"><h2 id="dashboard-playing-heading"><Monitor size={19} /> Reproducción por dispositivo</h2></div>
      {data.playbackSessions?.length ? <ul className="dashboard-jobs">{data.playbackSessions.map(item => <li key={item.id}>
        <div><Link to={'/media/' + item.mediaId}><strong>{item.title}</strong></Link>
          <p>{item.account} · {item.device} · {item.paused ? 'En pausa' : 'Reproduciendo'} · {clock(item.position)}</p></div>
        <div><strong>{[{ direct: 'Directo', remux: 'Vídeo original', transcode: 'Conversión', offline: 'Descarga' }[item.mode],
          item.codec && (videoNames[item.codec] || item.codec), item.height && item.height + 'p', item.engine].filter(Boolean).join(' · ')}</strong>
          {item.reason && <p>{item.reason}</p>}</div>
      </li>)}</ul> : <p>Sin reproducciones recientes.</p>}
    </section>
    {data.transcodes && <section className="panel dashboard-encoding" aria-labelledby="dashboard-encoding-heading">
      <div className="panel-heading"><h2 id="dashboard-encoding-heading"><Cpu size={19} /> Procesamiento de vídeo</h2>
        <Link to="/admin/configuracion" className="section-link">Ajustes <ArrowUpRight size={15} /></Link></div>
      {data.transcodes.active.length ? <ul className="dashboard-jobs">
        {data.transcodes.active.map(task => <li key={task.id}>
          <span>{task.mediaId ? <Link to={'/media/' + task.mediaId}>{task.title}</Link> : task.title}</span>
          <small>{[!task.encoder ? 'Preparando' : task.encoder === 'copy' ? 'Vídeo original' : videoEngineLabel(task.encoder),
            task.codec && videoNames[task.codec], task.codec && task.encoder !== 'copy' && 'Hasta ' + task.maximum + 'p',
            task.hardwareDecode && (task.encoder?.endsWith('_videotoolbox') ? 'Decodificación VideoToolbox' : 'Decodificación Direct3D 11'), task.throttled && 'Búfer preparado'].filter(Boolean).join(' · ')}</small></li>)}
      </ul> : <p>Sin conversiones en curso.</p>}
      <small>{data.transcodes.active.length} de {data.transcodes.limit} procesos en uso</small>
    </section>}

    <div className="dashboard-details">
      <section className="panel dashboard-activity">
        <div className="panel-heading"><h2><Activity size={19} /> Actividad reciente</h2><Link className="section-link" to="/admin/logs">Ver registro <ArrowUpRight size={15} /></Link></div>
        {data.activity.length ? <ol className="dashboard-timeline">{data.activity.map(row => <li key={row.id}><i /><div><strong>{row.message}</strong><small>{row.actor || 'Servidor'} · {timestamps.format(new Date(row.time))}</small></div></li>)}</ol> :
          <p>El registro todavía está vacío.</p>}
      </section>
      <div className="dashboard-side">
        <section className="panel">
          <div className="panel-heading"><h2><HardDrive size={19} /> Almacenamiento</h2><Link className="section-link" to="/admin/almacenamiento" aria-label="Ver almacenamiento"><ArrowUpRight size={17} /></Link></div>
          {storage ? <div className="dashboard-disk"><strong>{bytes(storage.available)} libres</strong>
            <progress aria-label="Espacio ocupado en el disco de UmbraStream" max={100} value={usage} /><small>De {bytes(storage.capacity)} en el disco de UmbraStream</small></div> :
            <p>Capacidad del disco no disponible.</p>}
        </section>
        <section className="panel">
          <div className="panel-heading"><h2><Database size={19} /> Escaneos</h2><Link to="/admin/tareas" className="section-link">Ver tareas <ArrowUpRight size={15} /></Link></div>
          {queued.length ? <ul className="dashboard-jobs">{queued.map(job => <li key={job.id}>
            <span>{job.library?.name}</span><small>{job.status === 'queued' ? 'En cola' : job.processed + ' / ' + job.total}</small>
          </li>)}</ul> : <p>Sin escaneos recientes en curso.</p>}
          <Link className="section-link" to="/admin/catalogo">{data.scheduledMinutes ? 'Escaneo automático cada ' + data.scheduledMinutes + ' min' : 'Escaneo automático desactivado'}</Link>
        </section>
      </div>
    </div>
  </div>;
}

export function Sessions() {
  const resource = useResource<(User & { count: number; expiresAt?: string })[]>('/api/admin/sessions', 10000);
  return <section className="panel">
    <div className="panel-heading"><h2><Users size={19} /> Sesiones por cuenta</h2><button className="button secondary compact" onClick={resource.refresh}><RefreshCw size={15} /> Actualizar</button></div>
    {resource.error && <Message retry={resource.refresh}>{resource.error}</Message>}
    {resource.loading && <Skeleton />}
    {resource.data?.length === 0 && <Empty icon={Users} title="Sin sesiones vigentes" />}
    <div className="admin-list">{resource.data?.map(account => <article className="admin-item" key={account.id}>
      <span className="avatar">{account.name.slice(0, 1).toUpperCase()}</span>
      <div className="admin-item-main"><strong>{account.name}</strong><small>@{account.username}</small></div>
      <div className="disk-status"><strong>{account.count} {account.count === 1 ? 'sesión vigente' : 'sesiones vigentes'}</strong>
        {account.expiresAt && <small>Vencimiento más lejano · {timestamps.format(new Date(account.expiresAt))}</small>}</div>
    </article>)}</div>
  </section>;
}
