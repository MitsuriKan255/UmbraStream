import { ArrowDown, ArrowLeft, ArrowUp, Captions, Check, Clapperboard, ImagePlus, Keyboard, LayoutGrid, Monitor, UserRound } from 'lucide-react';
import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, NavLink, useParams } from 'react-router-dom';
import { defaultHomeOrder, type HomeSection, type Library, type PersonalSettings, type PreferredLanguage, type User, type UserPreferences } from '../../../../../packages/shared';
import { AccountAvatar, Message, Skeleton } from '../../components/ui';
import { ControlNav } from '../../components/ControlNav';
import { HomeShelves } from './HomeShelves';
import { api, errorText, useResource } from '../../lib/api';
import { captionClass, videoNames } from '../player/options';

const homeLabels: Record<HomeSection, string> = {
  libraries: 'Bibliotecas', resume: 'Continuar viendo', listening: 'Continuar escuchando', nextUp: 'A continuación',
  recent: 'Añadido recientemente por biblioteca', recentEpisodes: 'Episodios recientes', recommended: 'Recomendaciones'
};

const navigation = [
  ['perfil', 'Perfil', UserRound], ['apariencia', 'Apariencia', Monitor], ['inicio', 'Pantalla de inicio', LayoutGrid],
  ['reproduccion', 'Reproducción', Clapperboard], ['subtitulos', 'Subtítulos', Captions], ['controles', 'Controles', Keyboard]
] as const;

const languages: Record<PreferredLanguage, string> = {
  auto: 'Automático', es: 'Español', en: 'Inglés', ja: 'Japonés', fr: 'Francés', it: 'Italiano',
  de: 'Alemán', pt: 'Portugués', ko: 'Coreano', zh: 'Chino'
};

function Result({ value }: { value?: { message: string; failed?: boolean } }) {
  if (!value) return null;
  return value.failed ? <Message>{value.message}</Message> : <span className="success-text" role="status"><Check size={16} /> {value.message}</span>;
}

function Profile({ account, avatar, changeAvatar, changeAccount }: {
  account: User; avatar: string | null; changeAvatar: (value: string | null) => void; changeAccount: (value: User) => void;
}) {
  const [busy, setBusy] = useState('');
  const [result, setResult] = useState<{ field: string; message: string; failed?: boolean }>();
  async function run(field: string, message: string, action: () => Promise<void>) {
    setBusy(field);
    setResult(undefined);
    try { await action(); setResult({ field, message }); }
    catch (error) { setResult({ field, message: errorText(error), failed: true }); }
    finally { setBusy(''); }
  }

  function choose(file: File) {
    void run('avatar', 'Imagen actualizada.', async () => {
      if (file.size > 2 * 1024 * 1024) throw new Error('La imagen debe ocupar como máximo 2 MB.');
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1]);
        reader.onerror = () => reject(new Error('No se pudo leer la imagen.'));
        reader.readAsDataURL(file);
      });
      const updated = await api<{ avatar: string }>('/api/me/avatar', { method: 'PUT', body: { image: data } });
      changeAvatar(updated.avatar);
    });
  }

  function saveName(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void run('name', 'Nombre actualizado.', async () => {
      changeAccount(await api<User>('/api/me/profile', { method: 'PATCH', body: { name: form.get('name') } }));
    });
  }

  function savePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    void run('password', 'Contraseña actualizada. Las demás sesiones se han cerrado.', async () => {
      if (values.get('next') !== values.get('confirm')) throw new Error('Las contraseñas nuevas no coinciden.');
      await api('/api/auth/password', { method: 'PUT', body: { current: values.get('current'), next: values.get('next') } });
      form.reset();
    });
  }

  return <div className="page-stack">
    <section className="panel"><div className="profile-editor">
      <AccountAvatar account={account} avatar={avatar} large />
      <div><h2>{account.name}</h2><p>@{account.username}</p>
        <div className="button-row">
          <label className="button secondary avatar-upload"><ImagePlus size={17} /> Cambiar imagen
            <input type="file" aria-label="Cambiar imagen" accept="image/jpeg,image/png,image/webp,image/avif" disabled={Boolean(busy)}
              onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) choose(file); }} />
          </label>
          {avatar && <button className="button plain danger-text" disabled={Boolean(busy)} onClick={() => void run('avatar', 'Imagen eliminada.', async () => {
            await api('/api/me/avatar', { method: 'DELETE' });
            changeAvatar(null);
          })}>Quitar imagen</button>}
        </div>
        {result?.field === 'avatar' && <Result value={result} />}
      </div>
    </div>
    <form className="form-stack" onSubmit={saveName}>
      <label>Nombre visible<input name="name" defaultValue={account.name} maxLength={80} required /></label>
      <div className="button-row"><button className="button primary" disabled={Boolean(busy)}>Guardar nombre</button>{result?.field === 'name' && <Result value={result} />}</div>
    </form></section>
    <section className="panel"><h2>Cambiar contraseña</h2>
      <form className="form-stack" onSubmit={savePassword}>
        <label>Contraseña actual<input type="password" name="current" autoComplete="current-password" required maxLength={72} /></label>
        <div className="form-columns">
          <label>Nueva contraseña<input type="password" name="next" autoComplete="new-password" required minLength={10} maxLength={72} /></label>
          <label>Confirmar nueva contraseña<input type="password" name="confirm" autoComplete="new-password" required minLength={10} maxLength={72} /></label>
        </div>
        <div className="button-row"><button className="button primary" disabled={Boolean(busy)}>Guardar contraseña</button>{result?.field === 'password' && <Result value={result} />}</div>
      </form>
    </section>
  </div>;
}

function Toggle({ label, checked, change, help }: { label: string; checked: boolean; change: (value: boolean) => void; help?: string }) {
  return <label className="preference-toggle"><span><strong>{label}</strong>{help && <small>{help}</small>}</span>
    <input type="checkbox" checked={checked} onChange={event => change(event.currentTarget.checked)} />
  </label>;
}

function HomeOrder({ current, update, reset }: { current: HomeSection[]; update: (value: HomeSection[]) => void; reset: () => void }) {
  const all = Object.keys(homeLabels) as HomeSection[];
  const available = all.filter(key => !current.includes(key));
  function replace(index: number, selection: string) {
    if (!selection) {
      update(current.filter((_, position) => position !== index));
      return;
    }
    const key = selection as HomeSection;
    const next = [...current];
    const existing = next.indexOf(key);
    if (existing >= 0) next[existing] = next[index];
    next[index] = key;
    update(next);
  }
  return <div className="home-order">
    {current.map((key, index) => <label className="home-order-row" key={index}>
      <span>Sección {index + 1}</span>
      <select value={key} onChange={event => replace(index, event.target.value)}>
        <option value="">Ocultar sección</option>
        {all.map(section => <option key={section} value={section}>{homeLabels[section]}</option>)}
      </select>
    </label>)}
    {available.length > 0 && <label className="home-order-row">
      <span>Añadir sección</span>
      <select value="" onChange={event => event.target.value && update([...current, event.target.value as HomeSection])}>
        <option value="">Elige una sección</option>
        {available.map(key => <option key={key} value={key}>{homeLabels[key]}</option>)}
      </select>
    </label>}
    <button type="button" className="button secondary compact" onClick={reset}>Restablecer diseño de Inicio</button>
  </div>;
}

function LibraryOrder({ order, update }: { order: string[]; update: (order: string[]) => void }) {
  const { data } = useResource<Library[]>('/api/libraries');
  if (!data || data.length < 2) return null;
  const byId = new Map(data.map(library => [library.id, library]));
  const sorted = [...new Set([...order.filter(id => byId.has(id)), ...data.map(library => library.id)])];
  function move(index: number, direction: number) {
    const next = [...sorted];
    [next[index], next[index + direction]] = [next[index + direction], next[index]];
    update(next);
  }
  return <div className="home-order">
    <h2>Orden de las bibliotecas</h2>
    {sorted.map((id, index) => <div className="button-row" key={id}>
      <span>{byId.get(id)?.name}</span>
      <button className="icon-button" type="button" disabled={index === 0} aria-label={'Subir ' + byId.get(id)?.name} onClick={() => move(index, -1)}><ArrowUp size={16} /></button>
      <button className="icon-button" type="button" disabled={index === sorted.length - 1} aria-label={'Bajar ' + byId.get(id)?.name} onClick={() => move(index, 1)}><ArrowDown size={16} /></button>
    </div>)}
  </div>;
}

function Preferences({ tab, options, onSave }: { tab: string; options: UserPreferences; onSave: (options: UserPreferences) => void }) {
  const [draft, setDraft] = useState<Partial<UserPreferences>>({});
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ message: string; failed?: boolean }>();
  const value = { ...options, ...draft };
  const changed = Object.keys(draft).length > 0;
  function field<K extends keyof UserPreferences>(name: K, selected: UserPreferences[K]) {
    setDraft(current => ({ ...current, [name]: selected }));
    setResult(undefined);
  }
  function toggle<K extends keyof UserPreferences & BooleanFields>(name: K, label: string, help?: string) {
    return <Toggle label={label} checked={value[name]} change={selected => field(name, selected)} help={help} />;
  }
  function select<K extends keyof UserPreferences>(name: K, label: string, choices: readonly (readonly [UserPreferences[K], string])[]) {
    return <label>{label}<select value={String(value[name])} onChange={event => {
      const match = choices.find(([entry]) => String(entry) === event.target.value);
      if (match) field(name, match[0]);
    }}>{choices.map(([entry, title]) => <option key={String(entry)} value={String(entry)}>{title}</option>)}</select></label>;
  }

  const languageOptions = Object.entries(languages) as [PreferredLanguage, string][];
  let content: ReactNode;
  switch (tab) {
    case 'apariencia':
      content = <>
        <fieldset className="theme-picker"><legend>Tema de UmbraStream</legend>
          {([
            ['oled', 'Negro OLED'], ['blue', 'Azul oscuro'], ['graphite', 'Grafito'], ['forest', 'Bosque'],
            ['plum', 'Ciruela'], ['copper', 'Cobre'], ['petrol', 'Petróleo']
          ] as const).map(([theme, label]) => <label key={theme} data-theme={theme} className="theme-choice">
            <input type="radio" name="theme" checked={value.theme === theme} onChange={() => field('theme', theme)} />
            <span className="theme-sample" aria-hidden="true"><i /><b /><em /></span>
            <span>{label}</span>
          </label>)}
        </fieldset>
        <div className="form-columns">
          {select('density', 'Densidad de la cuadrícula', [['normal', 'Normal'], ['compact', 'Compacta']])}
          <label>Elementos por página
            <input type="number" min={1} max={1000} step={1} required value={value.pageSize || ''} aria-describedby="page-size-range"
              onChange={event => field('pageSize', Number(event.target.value))} />
            <small id="page-size-range">Entre 1 y 1000 títulos.</small>
          </label>
        </div>
        {select('motion', 'Animaciones', [['system', 'Según el sistema'], ['reduced', 'Reducidas']])}
        {toggle('backdrops', 'Fondos de portada', 'Muestra imágenes de fondo en Inicio y las fichas.')}
      </>;
      break;
    case 'inicio':
      content = <>
        {toggle('featured', 'Mostrar recomendaciones destacadas')}
        {!!value.dismissedRecommendations?.length && <button type="button" className="button secondary" onClick={() => field('dismissedRecommendations', [])}>
          Recuperar recomendaciones descartadas
        </button>}
        {toggle('hideWatched', 'Ocultar el contenido visto de los añadidos recientes')}
        <label>Días en «A continuación»<input type="number" min={0} max={3650} required value={value.nextUpDays}
          onChange={event => field('nextUpDays', Number(event.target.value))} /><small>Usa 0 para conservar el historial sin límite.</small></label>
        <h2>Orden de las secciones</h2>
        <HomeOrder current={value.homeSections} update={sections => field('homeSections', sections)}
          reset={() => setDraft(current => ({ ...current, homeSections: [...defaultHomeOrder], featured: true }))} />
        <LibraryOrder order={value.homeLibraryOrder ?? []} update={order => field('homeLibraryOrder', order)} />
        {!!value.hiddenResume?.length && <button type="button" className="button secondary" onClick={() => field('hiddenResume', [])}>
          Volver a mostrar lo ocultado en «Continuar viendo»
        </button>}
        <HomeShelves shelves={value.savedShelves ?? []} update={shelves => field('savedShelves', shelves)} />
      </>;
      break;
    case 'reproduccion':
      content = <>
        <div className="form-columns">
          {select('audioLanguage', 'Idioma de audio preferido', languageOptions)}
          {select('rememberTracks', 'Recordar pistas de audio y subtítulos', [['device', 'Elegir antes de reproducir'], ['always', 'Siempre en este dispositivo'], ['never', 'Nunca']])}
        </div>
        {toggle('preferDefaultAudio', 'Priorizar la pista predeterminada del archivo')}
        <div className="form-columns">
          {select('codec', 'Códec de transcodificación preferido', [['auto', 'Automático'], ['h264', videoNames.h264], ['hevc', videoNames.hevc], ['av1', videoNames.av1]])}
          {select('maxResolution', 'Resolución máxima', [['auto', 'Automática'], [480, '480p'], [720, '720p'], [1080, '1080p'], [1440, '1440p'], [2160, '2160p']])}
        </div>
        <h2>Calidad en casa y fuera</h2>
        <div className="form-columns">
          {select('networkProfile', 'Perfil de red', [['auto', 'Automático'], ['home', 'Siempre en casa'], ['remote', 'Siempre fuera de casa']])}
          {select('remoteResolution', 'Resolución fuera de casa', [['auto', 'Automática'], [480, '480p'], [720, '720p'], [1080, '1080p'], [1440, '1440p'], [2160, '2160p']])}
          <label>Bitrate en casa (Mb/s)<input type="number" min={0} max={80} step="any" value={value.homeBitrate ?? 0}
            onChange={event => field('homeBitrate', Number(event.target.value))} /><small>0 aplica el ajuste del servidor.</small></label>
          <label>Bitrate fuera de casa (Mb/s)<input type="number" min={0} max={80} step="any" value={value.remoteBitrate ?? 0}
            onChange={event => field('remoteBitrate', Number(event.target.value))} /></label>
        </div>
        <div className="form-columns">
          {select('hdrMode', 'Rango dinámico', [['auto', 'Según la pantalla'], ['preserve', 'Conservar HDR'], ['sdr', 'Convertir HDR a SDR']])}
          {select('audioMode', 'Salida de audio', [['stereo', 'Estéreo compatible'], ['surround', 'Conservar multicanal'], ['dialog', 'Estéreo con realce de diálogos']])}
        </div>
        <h2>Segmentos</h2>
        <div className="form-columns">
          {(['skipIntro', 'skipRecap', 'skipCredits'] as const).map(key => <div key={key}>{select(key,
            { skipIntro: 'Intro', skipRecap: 'Resumen', skipCredits: 'Créditos' }[key],
            [['button', 'Mostrar botón'], ['auto', 'Saltar automáticamente'], ['off', 'Reproducir completo']])}</div>)}
        </div>
        {toggle('autoplay', 'Reproducir el siguiente episodio automáticamente')}
        {toggle('nextInfo', 'Mostrar la información del siguiente episodio')}
      </>;
      break;
    case 'subtitulos':
      content = <>
        <div className="form-columns">
          {select('subtitleMode', 'Activación inicial', [['manual', 'Manual'], ['preferred', 'Cuando haya una pista en mi idioma'], ['always', 'Siempre que haya una pista']])}
          {select('subtitleLanguage', 'Idioma de subtítulos preferido', languageOptions)}
          {select('subtitleSize', 'Tamaño del texto', [['small', 'Pequeño'], ['normal', 'Normal'], ['large', 'Grande']])}
          {select('subtitleColor', 'Color del texto', [['white', 'Blanco'], ['yellow', 'Amarillo']])}
        </div>
        {toggle('subtitleBackground', 'Mostrar fondo detrás de los subtítulos')}
        <div className="caption-preview" aria-label="Vista previa de subtítulos">
          <span className={captionClass(value)}>Vista previa de subtítulos</span>
        </div>
      </>;
      break;
    default:
      content = <>
        <div className="form-columns">
          <label>Retroceso (segundos)<input type="number" min={5} max={120} required value={value.rewind} onChange={event => field('rewind', Number(event.target.value))} /></label>
          <label>Avance (segundos)<input type="number" min={5} max={120} required value={value.forward} onChange={event => field('forward', Number(event.target.value))} /></label>
        </div>
        {toggle('keyboard', 'Atajos de teclado del reproductor', 'Espacio, flechas, M para silenciar y F para pantalla completa.')}
        {toggle('doubleTap', 'Doble toque o clic para saltar')}
      </>;
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    try {
      onSave(await api<UserPreferences>('/api/me/preferences', { method: 'PATCH', body: draft }));
      setDraft({});
      setResult({ message: 'Preferencias guardadas.' });
    } catch (error) { setResult({ message: errorText(error), failed: true }); }
    finally { setBusy(false); }
  }

  return <section className="panel preferences-panel">
    <form onSubmit={save} className="form-stack">
      <fieldset className="preference-fields" disabled={busy}>{content}</fieldset>
      <div className="button-row preference-save"><button className="button primary" disabled={busy || !changed}>{busy ? 'Guardando…' : 'Guardar preferencias'}</button>
        {changed && <button type="button" className="button plain" disabled={busy} onClick={() => setDraft({})}>Descartar cambios</button>}
        <Result value={result} />
      </div>
    </form>
  </section>;
}

type BooleanFields = { [K in keyof UserPreferences]: UserPreferences[K] extends boolean ? K : never }[keyof UserPreferences];

export function Account({ account, settings, loading, error, refresh, save, changeAccount }: {
  account: User; settings?: PersonalSettings; loading: boolean; error?: string; refresh: () => void;
  save: (settings: PersonalSettings) => void; changeAccount: (account: User) => void;
}) {
  const { tab } = useParams();
  const selected = navigation.find(([path]) => path === tab);
  return <section className="account-settings">
    <aside className="account-side">
      <Link className="back-link" to="/"><ArrowLeft size={16} /> Volver a Inicio</Link>
      <div className="account-sidebar-profile"><AccountAvatar account={account} avatar={settings?.avatar} /><div><strong>{account.name}</strong><small>@{account.username}</small></div></div>
      <ControlNav label="Ajustes personales">
        {navigation.map(([path, label, Icon]) => <NavLink to={'/cuenta/' + path} key={path}><Icon size={17} /> {label}</NavLink>)}
      </ControlNav>
    </aside>
    <div className="page-stack control-main">
      <header className="control-heading"><span className="eyebrow">Tu cuenta</span><h1>{selected?.[1] ?? 'Ajustes personales'}</h1></header>
      {!settings ? (loading ? <Skeleton /> : <Message retry={refresh}>{error}</Message>) : selected ?
        (selected[0] === 'perfil' ? <Profile account={account} avatar={settings.avatar} changeAvatar={avatar => save({ ...settings, avatar })} changeAccount={changeAccount} /> :
          <Preferences key={selected[0]} tab={selected[0]} options={settings.options} onSave={options => save({ ...settings, options })} />) :
        <div className="account-grid">{navigation.map(([path, label, Icon]) => <Link key={path} to={'/cuenta/' + path}><Icon size={22} /><strong>{label}</strong></Link>)}</div>}
    </div>
  </section>;
}
