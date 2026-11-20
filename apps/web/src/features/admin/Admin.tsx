import { Activity, Archive, ArrowLeft, ChevronRight, CirclePlus, Clapperboard, Database, Ellipsis, FileInput, FileText, HardDrive, LayoutDashboard, LibraryBig, ListFilter, RefreshCw, Server, Settings2, UserRoundCheck, Users } from 'lucide-react';
import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, NavLink, useParams, useSearchParams } from 'react-router-dom';
import type { Library, ScanJob, User } from '../../../../../packages/shared';
import { Art, Empty, JobChip, LibraryIcon, Message, Skeleton } from '../../components/ui';
import { ControlNav } from '../../components/ControlNav';
import { api, errorText, useResource } from '../../lib/api';
import { bytes, date, libraryLabels } from '../../lib/format';
import { ServerSettings } from '../settings/Settings';
import { Dashboard, Sessions } from './Dashboard';
import { WorkPanel } from '../maintenance/MediaWork';
import { Backups } from './Backups';
import { DiagnosticPicker } from './DiagnosticPicker';
import { EpisodeReview } from './EpisodeReview';
import { JellyfinImport } from './JellyfinImport';
import { Relocation } from './Relocation';
import { MetadataReview } from './MetadataReview';

const adminGroups = [
  { label: 'Servidor', links: [['panel', 'Panel del servidor', LayoutDashboard], ['general', 'General', Settings2],
    ['usuarios', 'Usuarios', Users], ['sesiones', 'Sesiones', UserRoundCheck]] },
  { label: 'Multimedia', links: [['bibliotecas', 'Bibliotecas', LibraryBig], ['catalogo', 'Catálogo', ListFilter],
    ['metadatos', 'Metadatos', Database], ['revision', 'Revisión de metadatos', ListFilter], ['episodios', 'Revisión de episodios', Clapperboard], ['configuracion', 'Reproducción', Clapperboard], ['diagnostico', 'Diagnóstico de vídeo', Activity]] },
  { label: 'Mantenimiento', links: [['tareas', 'Tareas', Activity], ['procesamiento', 'Procesamiento', Clapperboard], ['almacenamiento', 'Almacenamiento', HardDrive],
    ['copias', 'Copias de seguridad', Archive], ['jellyfin', 'Importar desde Jellyfin', FileInput], ['sistema', 'Estado multimedia', Server], ['logs', 'Registros', FileText]] }
] as const;
const roleLabels = { admin: 'Administrador', user: 'Usuario', guest: 'Invitado' };

function Panel({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return <section className="panel"><div className="panel-heading"><h2>{title}</h2>{action}</div>{children}</section>;
}

function useAction(refresh: () => void) {
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const run = async (url: string, method: string, body?: unknown, success?: () => void) => {
    setSaving(true);
    setError('');
    try {
      await api(url, { method, body });
      refresh();
      success?.();
    } catch (error) { setError(errorText(error)); }
    finally { setSaving(false); }
  };
  return { run, error, saving };
}

function Confirm({ subject, onConfirm, onCancel, busy }: { subject: string; onConfirm: () => void; onCancel: () => void; busy: boolean }) {
  return <div className="confirm-box" role="group" aria-label="Confirmar eliminación">
    <p>¿Eliminar {subject}?</p><div className="button-row">
      <button className="button danger" disabled={busy} onClick={onConfirm}>Sí, eliminar</button>
      <button className="button secondary" onClick={onCancel}>Cancelar</button>
    </div></div>;
}

function LibraryForm({ item, save, cancel, busy }: { item?: Library; save: (body: unknown) => void; cancel: () => void; busy: boolean }) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    save({ name: form.get('name'), kind: form.get('kind'), language: form.get('language'),
      roots: String(form.get('roots')).split(/\r?\n/).map(path => path.trim()).filter(Boolean), externalMetadata: form.has('external') });
  }
  return <form className="form-stack" onSubmit={submit}>
    <div className="form-columns">
      <label>Nombre de la biblioteca<input name="name" maxLength={100} required defaultValue={item?.name} placeholder="Series" /></label>
      <label>Tipo de biblioteca<select name="kind" defaultValue={item?.kind ?? 'movie'}>{Object.entries(libraryLabels).map(([key, label]) => <option value={key} key={key}>{label}</option>)}</select></label>
    </div>
    <label>Carpetas del servidor<textarea name="roots" required rows={3} defaultValue={item?.roots?.map(root => root.path).join('\n')} placeholder="/ruta/absoluta/a/tu/biblioteca" />
      <small>Escribe una ruta absoluta por línea. Si registras una carpeta, también se escanean sus subcarpetas.</small>
      {item && <small>Cuando muevas archivos ya indexados, usa Reubicar carpeta para conservar sus fichas y su actividad.</small>}</label>
    <div className="form-columns">
      <label>Idioma de metadatos<input name="language" required pattern="[a-z]{2}(-[A-Z]{2})?" defaultValue={item?.language ?? 'es-ES'} placeholder="es-ES" /></label>
      <label className="checkbox align-bottom"><input type="checkbox" name="external" defaultChecked={item?.externalMetadata ?? true} /> Consultar proveedores externos</label>
    </div>
    <div className="button-row"><button className="button primary" disabled={busy}>{item ? 'Guardar biblioteca' : 'Crear y escanear'}</button>
      <button className="button secondary" type="button" onClick={cancel}>Cancelar</button></div>
  </form>;
}

function Libraries({ onChange }: { onChange: () => void }) {
  const resource = useResource<Library[]>('/api/libraries', 4000);
  const action = useAction(() => { resource.refresh(); onChange(); });
  const [query, setQuery] = useSearchParams();
  const [edit, setEdit] = useState('');
  const [relocate, setRelocate] = useState('');
  const [moved, setMoved] = useState<{ files: number; titles: number; jobId: string }>();
  const [remove, setRemove] = useState('');
  const [coverError, setCoverError] = useState('');
  async function pickCover(id: string, file?: File) {
    if (!file) return;
    setCoverError('');
    if (file.size > 2_950_000) { setCoverError('Selecciona una portada de hasta 2,9 MB.'); return; }
    try {
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1]);
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      await action.run('/api/libraries/' + id + '/cover', 'PUT', { image: data });
    } catch (error) { setCoverError(errorText(error)); }
  }
  const creating = query.get('crear') === '1';
  const form = resource.data?.find(item => item.id === edit);
  const moving = resource.data?.find(item => item.id === relocate);
  const stop = () => { setQuery({}); setEdit(''); };
  return <div className="page-stack">
    {(resource.error || action.error || coverError) && <Message>{action.error || resource.error || coverError}</Message>}
    {moving && <Relocation key={moving.id} library={moving} cancel={() => setRelocate('')} done={result => {
      setRelocate(''); setMoved(result); resource.refresh(); onChange();
    }} />}
    {moved && <div className="notice" role="status">{moved.files} archivos vinculados a {moved.titles} fichas.
      {' '}<Link to={'/admin/tareas?job=' + moved.jobId}>Ver escaneo de comprobación</Link></div>}
    {(creating || form) && <Panel title={form ? 'Editar biblioteca' : 'Nueva biblioteca'}>
      <LibraryForm key={form?.id ?? 'new'} item={form} busy={action.saving} cancel={stop} save={body => void action.run('/api/libraries' + (form ? '/' + form.id : ''), form ? 'PATCH' : 'POST', body, stop)} />
    </Panel>}
    <section className="admin-library-section" aria-label="Bibliotecas configuradas">
      <div className="button-row">
        <button className="button primary" onClick={() => { setRelocate(''); setEdit(''); setQuery({ crear: '1' }); }}><CirclePlus size={17} /> Nueva biblioteca</button>
        <button className="button secondary" disabled={action.saving || !resource.data?.length} onClick={() => void action.run('/api/libraries/scan', 'POST')}>
          <RefreshCw size={16} /> Escanear todas
        </button>
      </div>
      {resource.loading && <Skeleton />}
      {resource.data?.length === 0 && <Empty icon={LibraryBig} title="Aún no hay bibliotecas">Crea una biblioteca para escanear una o varias carpetas.</Empty>}
      <div className="admin-library-grid">{resource.data?.map(item => {
        const job = item.jobs?.[0];
        const active = job?.status === 'queued' || job?.status === 'running';
        return <article className="admin-library-card" key={item.id}>
          <Link className="admin-library-art" to={'/biblioteca/' + item.id}>
            <Art kind={item.kind === 'music' ? 'album' : item.kind === 'photo' ? 'gallery' : item.kind} src={item.cover} />
            <span><LibraryIcon kind={item.kind} size={20} /><strong>{item.name}</strong></span>
          </Link>
          <div className="admin-library-info">
            <div><small>{libraryLabels[item.kind]} · {item._count?.items ?? 0} títulos</small><JobChip job={job} /></div>
            <details className="library-menu">
              <summary className="icon-button" aria-label={'Opciones de ' + item.name}><Ellipsis size={20} /></summary>
              <div>
                {job && <Link className="button plain compact" to={'/admin/tareas?job=' + job.id}>Ver tarea</Link>}
                <button className="button plain compact" disabled={action.saving || active} onClick={() => void action.run('/api/libraries/' + item.id + '/scan', 'POST', { mode: 'incremental' })}>Escanear</button>
                <button className="button plain compact" disabled={action.saving || active} onClick={() => void action.run('/api/libraries/' + item.id + '/scan', 'POST', { mode: 'full' })}>Reescaneo completo</button>
                {['show', 'movie'].includes(item.kind) && <button className="button plain compact" disabled={action.saving || active}
                  onClick={() => void action.run('/api/libraries/' + item.id + '/scan', 'POST', { mode: 'organize' })}>Revisar duplicados</button>}
                <label className="button plain compact">Elegir portada<input className="visually-hidden" type="file" accept="image/png,image/jpeg,image/webp,image/avif,image/gif"
                  onChange={event => { void pickCover(item.id, event.target.files?.[0]); event.target.value = ''; }} /></label>
                {item.customCover && <button className="button plain compact" disabled={action.saving} onClick={() => void action.run('/api/libraries/' + item.id + '/cover', 'DELETE')}>Restaurar portada automática</button>}
                <button className="button plain compact" disabled={active} onClick={() => { setRelocate(''); setQuery({}); setEdit(item.id); }}>Editar</button>
                {!!item.roots?.length && <button className="button plain compact" disabled={active}
                  onClick={() => { stop(); setMoved(undefined); setRelocate(item.id); }}>Reubicar carpeta</button>}
                <button className="button plain compact danger-text" disabled={active} onClick={() => setRemove(item.id)}>Eliminar</button>
              </div>
            </details>
          </div>
          {item.roots?.map(root => <small className="library-card-path" key={root.id}>{root.path}</small>)}
          {remove === item.id && <Confirm subject={'la biblioteca «' + item.name + '» y su catálogo'} busy={action.saving} onCancel={() => setRemove('')}
            onConfirm={() => void action.run('/api/libraries/' + item.id, 'DELETE', undefined, () => setRemove(''))} />}
        </article>;
      })}</div>
    </section>
  </div>;
}

type AdminUser = User & { grants: { libraryId: string }[] };
function UserForm({ item, libraries, busy, cancel, save, self }: { item?: AdminUser; libraries: Library[]; busy: boolean; cancel: () => void; save: (body: unknown) => void; self: boolean }) {
  const [role, setRole] = useState<User['role']>(item?.role ?? 'user');
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    save({ name: form.get('name'), username: form.get('username'), ...(form.get('password') ? { password: form.get('password') } : {}),
      role, active: self || form.has('active'), libraries: role === 'guest' ? form.getAll('library') : [] });
  }
  return <form className="form-stack" onSubmit={submit}>
    <div className="form-columns"><label>Nombre<input name="name" required maxLength={80} defaultValue={item?.name} /></label>
      <label>Usuario<input name="username" required minLength={3} maxLength={40} autoComplete="off" defaultValue={item?.username} /></label></div>
    <div className="form-columns"><label>Contraseña<input name="password" type="password" minLength={10} maxLength={72} autoComplete="new-password" required={!item} placeholder={item ? 'Opcional' : 'Al menos 10 caracteres'} /></label>
      <label>Rol<select value={role} disabled={self} onChange={e => setRole(e.target.value as User['role'])}>
        {Object.entries(roleLabels).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
      </select></label></div>
    <label className="checkbox"><input type="checkbox" name="active" defaultChecked={item?.active ?? true} disabled={self} /> Cuenta activa</label>
    {role === 'guest' && <fieldset><legend>Bibliotecas permitidas</legend>
      {libraries.length ? libraries.map(lib => <label className="checkbox" key={lib.id}><input type="checkbox" name="library" value={lib.id}
        defaultChecked={item?.grants.some(grant => grant.libraryId === lib.id)} /> {lib.name}</label>) : <p>Primero crea una biblioteca.</p>}</fieldset>}
    <div className="button-row"><button className="button primary" disabled={busy}>{item ? 'Guardar usuario' : 'Crear usuario'}</button>
      <button className="button secondary" type="button" onClick={cancel}>Cancelar</button></div>
  </form>;
}

function Accounts({ account, refreshAccount }: { account: User; refreshAccount: () => void }) {
  const list = useResource<AdminUser[]>('/api/users');
  const libraries = useResource<Library[]>('/api/libraries');
  const action = useAction(list.refresh);
  const [editing, setEditing] = useState('');
  const [remove, setRemove] = useState('');
  const item = list.data?.find(user => user.id === editing);
  return <div className="page-stack">
    {(list.error || libraries.error || action.error) && <Message>{action.error || list.error || libraries.error}</Message>}
    {(editing === 'new' || item) && <Panel title={item ? 'Editar usuario' : 'Nuevo usuario'}>
      <UserForm key={editing} item={item} libraries={libraries.data ?? []} self={item?.id === account.id} busy={action.saving} cancel={() => setEditing('')}
        save={body => void action.run('/api/users' + (item ? '/' + item.id : ''), item ? 'PATCH' : 'POST', body, () => {
          setEditing('');
          if (item?.id === account.id) refreshAccount();
        })} />
    </Panel>}
    <Panel title="Usuarios" action={<button className="button primary compact" onClick={() => setEditing('new')}><CirclePlus size={17} /> Nuevo usuario</button>}>
      {list.loading && <Skeleton />}
      <div className="admin-list">{list.data?.map(person => <article className="admin-item" key={person.id}>
        <span className="avatar">{person.name.slice(0, 1).toUpperCase()}</span>
        <div className="admin-item-main"><strong>{person.name} {person.id === account.id && <small>· Tú</small>}</strong>
          <small>@{person.username} · {roleLabels[person.role]} · {person.active ? 'Activo' : 'Desactivado'}</small></div>
        <div className="admin-item-actions"><button className="button secondary compact" onClick={() => setEditing(person.id)}>Editar</button>
          {person.id !== account.id && <button className="button plain compact danger-text" onClick={() => setRemove(person.id)}>Eliminar</button>}</div>
        {remove === person.id && <Confirm subject={'a «' + person.name + '» y su actividad'} busy={action.saving} onCancel={() => setRemove('')}
          onConfirm={() => void action.run('/api/users/' + person.id, 'DELETE', undefined, () => setRemove(''))} />}
      </article>)}</div>
    </Panel>
  </div>;
}

function taskResult(job: ScanJob) {
  if (job.mode !== 'organize') return job.processed + ' / ' + job.total + ' archivos';
  if (job.status === 'completed') return job.processed ? job.processed + (job.processed === 1 ? ' ficha agrupada' : ' fichas agrupadas') : 'Sin fichas duplicadas detectadas';
  return 'Revisión del catálogo';
}

function Tasks() {
  const [query, setQuery] = useSearchParams();
  const selection = query.get('job');
  const list = useResource<ScanJob[]>('/api/jobs', 2200);
  const info = useResource<ScanJob>(selection ? '/api/jobs/' + selection : null, 2800);
  const action = useAction(() => { list.refresh(); info.refresh(); });
  return <div className="page-stack">
    {(list.error || info.error || action.error) && <Message>{action.error || info.error || list.error}</Message>}
    {info.data && <Panel title={'Detalles de la tarea · ' + info.data.library?.name} action={<button className="button secondary compact" onClick={() => setQuery({})}>Cerrar</button>}>
      <div className="task-details"><JobChip job={info.data} /><span>{taskResult(info.data)} · Intento {info.data.attempt}</span></div>
      {info.data.errorCount > 0 && <ul className="task-errors">{info.data.errors?.map(row => <li key={row.id}><strong>{row.file}</strong><span>{row.message}</span></li>)}</ul>}
      {!info.data.errorCount && <p className="muted">Sin incidencias registradas.</p>}
    </Panel>}
    <Panel title="Tareas de escaneo">
      {list.loading && <Skeleton />}
      {list.data?.length === 0 && <Empty icon={Activity} title="Sin tareas">Los escaneos de biblioteca aparecerán aquí.</Empty>}
      <div className="admin-list">{list.data?.map(job => {
        const active = job.status === 'queued' || job.status === 'running';
        return <article className="admin-item" key={job.id}>
          <span className="admin-item-icon"><Activity size={19} /></span>
          <div className="admin-item-main"><button className="text-button" onClick={() => setQuery({ job: job.id })}>{job.library?.name ?? 'Biblioteca'} <ChevronRight size={14} /></button>
          <small>{job.mode === 'full' ? 'Escaneo completo' : job.mode === 'organize' ? 'Duplicados' : 'Incremental'} · {date(job.createdAt)} · {taskResult(job)}{job.errorCount ? ' · ' + job.errorCount + ' incidencias' : ''}</small>
            {active && <progress max={job.total || 1} value={job.total ? job.processed : undefined} aria-label="Progreso de escaneo" />}
          </div>
          <div className="admin-item-actions"><JobChip job={job} />
            {active && <button className="button secondary compact" disabled={action.saving || job.cancelRequested} onClick={() => void action.run('/api/jobs/' + job.id + '/cancel', 'POST')}>Cancelar tarea</button>}
            {['failed','cancelled','completed_with_errors'].includes(job.status) && <button className="button secondary compact" disabled={action.saving} onClick={() => void action.run('/api/jobs/' + job.id + '/retry', 'POST')}>Reintentar tarea</button>}
          </div>
        </article>;
      })}</div>
    </Panel>
  </div>;
}

type CacheSize = { bytes: number; files: number };
type CacheUsage = Record<'artwork' | 'previews' | 'hls' | 'offline', CacheSize> & { optimized: CacheSize & { pinnedFiles: number; pinnedBytes: number } };
const cacheGroups = [
  ['artwork', 'Imágenes en caché', 'Carátulas, fondos y otras imágenes generadas. Incluye previsualizaciones de versiones antiguas.'],
  ['previews', 'Previsualizaciones', 'Miniaturas que aparecen al desplazarte por el vídeo.'],
  ['hls', 'Vídeo temporal (HLS)', 'Segmentos de conversiones anteriores. Las sesiones en uso se conservan.'],
  ['optimized', 'Copias optimizadas', 'Versiones preparadas para reproducir. Puedes conservar copias concretas desde Procesamiento.']
] as const;

type Disk = { id: string; path: string; library: { name: string }; capacity: number | null; available: number | null; indexed: number; files: number };
function Storage() {
  const resource = useResource<Disk[]>('/api/admin/storage');
  return <div className="page-stack"><CacheStorage /><Panel title="Carpetas y capacidad">
    {resource.error && <Message retry={resource.refresh}>{resource.error}</Message>}
    {resource.loading && <Skeleton />}
    {resource.data?.length === 0 && <Empty icon={Database} title="Sin carpetas registradas" />}
    <div className="admin-list">{resource.data?.map(disk => <article className="admin-item" key={disk.id}>
      <span className="admin-item-icon"><HardDrive size={20} /></span>
      <div className="admin-item-main"><strong>{disk.library.name}</strong><small className="path">{disk.path}</small>
        <small>{disk.files} archivos indexados · {bytes(disk.indexed)}</small></div>
      <div className="disk-status"><strong>{bytes(disk.available)} disponibles</strong>{disk.capacity !== null && <small>{bytes(disk.capacity)} de capacidad</small>}</div>
    </article>)}</div>
  </Panel></div>;
}

function CacheStorage() {
  const usage = useResource<CacheUsage>('/api/admin/storage/cache');
  const [confirm, setConfirm] = useState<typeof cacheGroups[number][0]>();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');
  const [issue, setIssue] = useState('');

  async function clean(category: typeof cacheGroups[number][0]) {
    setBusy(true);
    setResult('');
    setIssue('');
    try {
      const freed = await api<CacheSize>('/api/admin/storage/cache/clean', { method: 'POST', body: { category } });
      setResult(freed.files ? 'Espacio liberado · ' + bytes(freed.bytes) + ' en ' + freed.files + (freed.files === 1 ? ' archivo.' : ' archivos.') : 'En este momento no hay archivos que se puedan liberar.');
      setConfirm(undefined);
    } catch (error) { setIssue(errorText(error)); }
    finally { setBusy(false); usage.refresh(); }
  }

  return <Panel title="Caché y copias del servidor" action={<button className="button secondary compact" disabled={busy} onClick={usage.refresh}><RefreshCw size={16} /> Actualizar</button>}>
    {usage.error && <Message retry={usage.refresh}>{usage.error}</Message>}
    {usage.loading && <Skeleton />}
    {usage.data && <div className="cache-grid">{cacheGroups.map(([key, label, description]) => {
      const size = usage.data![key];
      const pinned = usage.data!.optimized.pinnedFiles;
      return <article className="cache-card" key={key}>
        <div><h3>{label}</h3><p>{description}</p></div>
        <div className="cache-size"><strong>{bytes(size.bytes)}</strong><span>{size.files} archivos</span></div>
        {key === 'optimized' && <small>{pinned} {pinned === 1 ? 'copia conservada' : 'copias conservadas'} · {bytes(usage.data!.optimized.pinnedBytes)} · <Link to="/admin/procesamiento">Administrar copias</Link></small>}
        {confirm === key ? <Confirm subject={label.toLocaleLowerCase('es') + ' que se puedan liberar'} busy={busy}
          onConfirm={() => void clean(key)} onCancel={() => { if (!busy) setConfirm(undefined); }} />
          : <button type="button" className="button secondary compact" disabled={busy || size.files === 0 || key === 'optimized' && size.files === pinned}
            onClick={() => { setConfirm(key); setResult(''); setIssue(''); }}>Limpiar {label.toLocaleLowerCase('es')}</button>}
      </article>;
    })}</div>}
    {usage.data && <p className="muted">Descargas privadas preparadas en el servidor · {bytes(usage.data.offline.bytes)} en {usage.data.offline.files} archivos</p>}
    {issue && <Message>{issue}</Message>}
    {result && <p role="status">{result}</p>}
  </Panel>;
}

function Logs() {
  const entries = useResource<{ id: number; action: string; actor: string | null; message: string; time: string }[]>('/api/admin/logs?limit=100');
  return <Panel title="Registro de actividad" action={<button className="button secondary compact" onClick={entries.refresh}><RefreshCw size={15} /> Actualizar</button>}>
    {entries.error && <Message retry={entries.refresh}>{entries.error}</Message>}
    {entries.loading && <Skeleton />}
    {entries.data?.length === 0 && <Empty icon={FileText} title="Aún no hay entradas" />}
    <div className="admin-list">{entries.data?.map(entry => <article className="admin-item" key={entry.id}>
      <span className="admin-item-icon"><FileText size={18} /></span><div className="admin-item-main">
        <strong>{entry.message}</strong><small>{entry.action} · {entry.actor || 'Servidor'} · {new Date(entry.time).toLocaleString('es-ES')}</small>
      </div></article>)}</div>
  </Panel>;
}

export function Admin({ account, onLibraries, refreshAccount }: { account: User; onLibraries: () => void; refreshAccount: () => void }) {
  const { tab = 'panel' } = useParams();
  if (account.role !== 'admin') return <Empty title="Acceso restringido" action={<Link className="button secondary" to="/">Volver a inicio</Link>}>Esta sección requiere una cuenta de administrador.</Empty>;
  const views: Record<string, ReactNode> = { panel: <Dashboard />, general: <ServerSettings section="general" />,
    bibliotecas: <Libraries onChange={onLibraries} />, usuarios: <Accounts account={account} refreshAccount={refreshAccount} />,
    sesiones: <Sessions />, diagnostico: <DiagnosticPicker />, procesamiento: <WorkPanel admin account={account.id} />, tareas: <Tasks />, almacenamiento: <Storage />, logs: <Logs />, copias: <Backups />,
    configuracion: <ServerSettings section="playback" />, catalogo: <ServerSettings section="catalog" />,
    metadatos: <ServerSettings section="metadata" />, revision: <MetadataReview />, episodios: <EpisodeReview />, jellyfin: <JellyfinImport account={account} />, sistema: <ServerSettings section="system" /> };
  const active = adminGroups.flatMap(group => [...group.links]).find(([path]) => path === tab);
  return <section className="control-layout">
    <aside className="control-side">
      <Link className="back-link" to="/"><ArrowLeft size={16} /> Volver a Inicio</Link>
      <ControlNav label="Administración">
        {adminGroups.map(group => <div className="control-nav-group" key={group.label}>
          <span>{group.label}</span>
          {group.links.map(([path, label, Icon]) => <NavLink key={path} to={'/admin/' + path}><Icon size={17} /> {label}</NavLink>)}
        </div>)}
      </ControlNav>
    </aside>
    <div className="control-main page-stack">
      <header className="control-heading"><span className="eyebrow">Administración</span><h1>{active?.[1] ?? 'Panel del servidor'}</h1></header>
      {active ? views[tab] : views.panel}
    </div>
  </section>;
}
