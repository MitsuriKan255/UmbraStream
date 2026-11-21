import { ArrowLeftRight, ChevronDown, LogOut, Settings2, UserRound, X } from 'lucide-react';
import { Component, lazy, StrictMode, Suspense, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, NavLink, Navigate, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';
import type { Library, PersonalSettings, User } from '../../../../packages/shared';
import { AccountAvatar, Brand, Empty, Message, Skeleton } from '../components/ui';
import { NovaIcon, type Glyph } from '../components/NovaIcon';
import { SearchDialog } from '../components/SearchDialog';
import { Auth } from '../features/auth/Auth';
import { Home } from '../features/home/Home';
import { Catalog, Collections } from '../features/library/Library';
import { Details } from '../features/media-details/Details';
import { api, ApiError, errorText, useResource } from '../lib/api';
import '../styles/main.css';
import '../styles/cinema.css';
import '../styles/settings.css';

import { Bell, Download } from 'lucide-react';
import { WorkPanel, rememberOfflineAccount, syncOfflineProgress } from '../features/maintenance/MediaWork';
import { Notifications } from '../features/account/Notifications';
const Admin = lazy(() => import('../features/admin/Admin').then(module => ({ default: module.Admin })));
const Account = lazy(() => import('../features/account/Account').then(module => ({ default: module.Account })));
const Player = lazy(() => import('../features/player/Player').then(module => ({ default: module.Player })));

function OpeningIntro() {
  const [visible, setVisible] = useState(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
    try { return sessionStorage.getItem('nova:opening-seen') !== '1'; }
    catch { return true; }
  });
  useEffect(() => {
    if (!visible) return;
    try { sessionStorage.setItem('nova:opening-seen', '1'); } catch { /* Storage may be disabled. */ }
    const timer = window.setTimeout(() => setVisible(false), 1260);
    return () => window.clearTimeout(timer);
  }, [visible]);
  return visible ? <div className="opening-intro" aria-hidden="true">
    <div className="opening-mark"><img src="/umbra.svg" alt="" /><strong>UmbraStream</strong></div>
  </div> : null;
}
class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    return this.state.failed ? <main className="app-message"><Brand /><Message retry={() => location.reload()}>Algo falló al mostrar UmbraStream.</Message></main> : this.props.children;
  }
}

function ScrollTop() {
  const { pathname } = useLocation();
  useEffect(() => { window.scrollTo({ top: 0, behavior: 'instant' }); }, [pathname]);
  return null;
}
function CurrentDetails({ account, backdrops }: { account: User; backdrops?: boolean }) {
  const { id } = useParams();
  return <Details key={id} account={account} backdrops={backdrops} />;
}

const personal = [
  ['/coleccion/lista', 'Mi lista', 'list'],
  ['/coleccion/favoritos', 'Favoritos', 'favorite'],
  ['/coleccion/historial', 'Historial', 'history']
] as const satisfies readonly (readonly [string, string, Glyph])[];

function Shell({ account, update, changeAccount, logout }: { account: User; update: () => void; changeAccount: (account: User) => void; logout: () => Promise<void> }) {
  const { pathname, key: routeKey } = useLocation();
  const [drawer, setDrawer] = useState(false);
  const [commandRoute, setCommandRoute] = useState<string>();
  const [profile, setProfile] = useState(false);
  const [logoutError, setLogoutError] = useState('');
  const navigation = useRef<HTMLDialogElement>(null);
  const profileMenu = useRef<HTMLDivElement>(null);
  const libs = useResource<Library[]>('/api/libraries', 20000);
  const personalResource = useResource<PersonalSettings>('/api/me/preferences');
  const [savedSettings, setSavedSettings] = useState<PersonalSettings>();
  const personalSettings = savedSettings ?? personalResource.data;
  const preferences = personalSettings?.options;
  const apple = /Mac|iPhone|iPad/.test(navigator.platform);
  useEffect(() => {
    rememberOfflineAccount(account.id);
    const sync = () => { void syncOfflineProgress(account.id); };
    sync();
    window.addEventListener('online', sync);
    return () => window.removeEventListener('online', sync);
  }, [account.id]);

  useEffect(() => {
    if (preferences?.motion === 'reduced') document.documentElement.dataset.motion = 'reduced';
    return () => { delete document.documentElement.dataset.motion; };
  }, [preferences?.motion]);
  useEffect(() => {
    if (preferences?.theme && preferences.theme !== 'oled') document.documentElement.dataset.theme = preferences.theme;
    return () => { delete document.documentElement.dataset.theme; };
  }, [preferences?.theme]);

  useEffect(() => { setDrawer(false); setProfile(false); }, [pathname]);
  useLayoutEffect(() => { setCommandRoute(open => open === routeKey ? open : undefined); }, [routeKey]);
  useEffect(() => {
    const node = navigation.current;
    if (drawer && !node?.open) node?.showModal();
    else if (!drawer && node?.open) node.close();
  }, [drawer]);
  useLayoutEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (event.key === 'Escape') setProfile(false);
      if (!pathname.startsWith('/reproducir/') && !drawer && !event.repeat && (event.metaKey || event.ctrlKey) && (event.code === 'KeyK' || event.key.toLowerCase() === 'k')) {
        event.preventDefault();
        setCommandRoute(open => open === routeKey ? undefined : routeKey);
        setProfile(false);
      }
    }
    function outside(event: PointerEvent) {
      if (event.target instanceof Node && !profileMenu.current?.contains(event.target)) setProfile(false);
    }
    document.addEventListener('keydown', shortcut, true);
    document.addEventListener('pointerdown', outside);
    return () => {
      document.removeEventListener('keydown', shortcut, true);
      document.removeEventListener('pointerdown', outside);
    };
  }, [pathname, drawer, routeKey]);

  if (pathname.startsWith('/reproducir/')) {
    return <Suspense fallback={<main className="player-error"><Skeleton hero /></main>}>
      <Routes><Route path="/reproducir/:id" element={<Player accountId={account.id} canDiagnose={account.role === 'admin'} preferences={preferences}
        preferencesLoading={personalResource.loading} />} /><Route path="*" element={<Navigate to="/" replace />} /></Routes>
    </Suspense>;
  }

  return <div className="app-shell" data-density={preferences?.density}>
    <a href="#principal" className="skip-link">Saltar al contenido</a>
    <div className="workspace">
      <header className="topbar">
        <div className="nav-glass">
          <Link className="top-brand" to="/" aria-label="UmbraStream, inicio"><Brand /></Link>
          <nav className="desktop-navigation" aria-label="Navegación principal">
            <NavLink to="/" end>Inicio</NavLink>
            <NavLink to="/explorar">Explorar</NavLink>
            <button type="button" className={pathname.startsWith('/biblioteca/') ? 'active' : undefined} aria-expanded={drawer}
              onClick={() => setDrawer(true)}>Bibliotecas <ChevronDown size={13} /></button>
            <NavLink to="/coleccion/lista" className={pathname.startsWith('/coleccion/') ? 'active' : undefined}>Mi lista</NavLink>
          </nav>
          <div className="nav-tools">
            <button className="search-trigger" aria-label="Buscar en tu colección" aria-haspopup="dialog" onClick={() => setCommandRoute(routeKey)}>
              <NovaIcon name="search" size={21} /><span>Buscar</span><kbd>{apple ? '⌘' : 'Ctrl'} K</kbd>
            </button>
            <NavLink to="/avisos" aria-label="Avisos" title="Avisos" className="icon-button"><Bell size={19} /></NavLink>
            {account.role === 'admin' && <NavLink to="/admin/panel" aria-label="Administración" title="Administración"
              className={'icon-button admin-trigger' + (pathname.startsWith('/admin') ? ' active' : '')}><NovaIcon name="admin" /></NavLink>}
            <div className="profile" ref={profileMenu}>
              <button className="profile-button" onClick={() => setProfile(!profile)} aria-expanded={profile} aria-label="Menú de cuenta">
                <AccountAvatar account={account} avatar={personalSettings?.avatar} /><ChevronDown size={13} />
              </button>
              {profile && <div className="profile-menu">
                <div className="profile-identity"><strong>{account.name}</strong><small>@{account.username}</small></div>
                <Link to="/cuenta/perfil" onClick={() => setProfile(false)}><UserRound size={17} /> Perfil</Link>
                <Link to="/cuenta" onClick={() => setProfile(false)}><Settings2 size={17} /> Ajustes personales</Link>
                <hr />
                {personal.slice(1).map(([to, label, glyph]) => <Link to={to} key={to}><NovaIcon name={glyph} size={19} />{label}</Link>)}
                {account.role === 'admin' && <Link to="/admin/panel" onClick={() => setProfile(false)}><NovaIcon name="admin" size={19} /> Panel del servidor</Link>}
                <Link to="/descargas" onClick={() => setProfile(false)}><Download size={17} /> Descargas</Link>
                <hr />
                {window.novaApp?.changeServer && <button onClick={() => { setProfile(false); window.novaApp?.changeServer(); }}><ArrowLeftRight size={17} /> Cambiar servidor</button>}
                <button onClick={() => { setLogoutError(''); void logout().then(() => rememberOfflineAccount()).catch(error => setLogoutError(errorText(error))); }}><LogOut size={17} /> Cerrar sesión</button>
                {logoutError && <Message>{logoutError}</Message>}
              </div>}
            </div>
          </div>
        </div>
      </header>
      <main className={'content' + (pathname === '/' ? ' home-content' : '') + (pathname.startsWith('/admin') ? ' admin-content' : '')}
        id="principal" tabIndex={-1}>
        <div className="route-frame" key={pathname}>
          <Suspense fallback={<Skeleton />}><Routes>
            <Route path="/" element={<Home account={account} preferences={preferences} />} />
            <Route path="/descargas" element={<WorkPanel account={account.id} />} />
            <Route path="/avisos" element={<Notifications />} />
            <Route path="/explorar" element={<Catalog pageSize={preferences?.pageSize} />} />
            <Route path="/biblioteca/:id" element={<Catalog pageSize={preferences?.pageSize} />} />
            <Route path="/media/:id" element={<CurrentDetails account={account} backdrops={preferences?.backdrops} />} />
            <Route path="/coleccion/:tab" element={<Collections pageSize={preferences?.pageSize} />} />
            <Route path="/cuenta/:tab?" element={<Account account={account} settings={personalSettings} loading={personalResource.loading}
              error={personalResource.error} refresh={personalResource.refresh} save={setSavedSettings} changeAccount={changeAccount} />} />
            <Route path="/admin" element={<Navigate to="/admin/panel" replace />} />
            <Route path="/admin/:tab" element={<Admin account={account} onLibraries={libs.refresh} refreshAccount={update} />} />
            <Route path="*" element={<Empty title="Página no encontrada" action={<Link className="button secondary" to="/">Volver a inicio</Link>} />} />
          </Routes></Suspense>
        </div>
      </main>
    </div>
    <nav className="mobile-dock" aria-label="Navegación móvil">
      <NavLink to="/" end><NovaIcon name="home" /><span>Inicio</span></NavLink>
      <NavLink to="/explorar"><NovaIcon name="explore" /><span>Explorar</span></NavLink>
      <NavLink to="/coleccion/lista" className={pathname.startsWith('/coleccion/') ? 'active' : undefined}><NovaIcon name="list" /><span>Mi lista</span></NavLink>
      <button type="button" onClick={() => setDrawer(true)} aria-label="Abrir navegación" aria-haspopup="dialog" aria-expanded={drawer}>
        <NovaIcon name="menu" /><span>Menú</span>
      </button>
    </nav>
    <dialog ref={navigation} className="nav-drawer" aria-label="Bibliotecas y colecciones" onClose={() => setDrawer(false)}
      onClick={event => { if (event.target === event.currentTarget) setDrawer(false); }}>
      <div className="nav-drawer-inner">
        <div className="nav-drawer-header"><h2>Tu colección</h2>
          <button className="icon-button" aria-label="Cerrar navegación" onClick={() => setDrawer(false)}><X size={21} /></button></div>
        <nav aria-label="Menú principal">
          <div className="nav-section">
            {personal.map(([to, name, glyph]) => <NavLink to={to} key={to} className="nav-item" onClick={() => setDrawer(false)}><NovaIcon name={glyph} /><span>{name}</span></NavLink>)}
          </div>
          <div className="nav-section"><div className="nav-caption">Bibliotecas</div>
            {libs.data?.map(lib => <NavLink to={'/biblioteca/' + lib.id} className="nav-item" key={lib.id} onClick={() => setDrawer(false)}>
              <NovaIcon name={lib.kind === 'show' || lib.kind === 'movie' ? 'cinema' : 'collection'} /><span>{lib.name}</span></NavLink>)}
            {!libs.data?.length && account.role === 'admin' && <Link className="nav-item" to="/admin/bibliotecas?crear=1" onClick={() => setDrawer(false)}>
              <NovaIcon name="collection" /><span>Añadir biblioteca</span></Link>}
          </div>
          {account.role === 'admin' && <Link className="nav-item" to="/admin/panel" onClick={() => setDrawer(false)}>
            <NovaIcon name="admin" /><span>Administración</span></Link>}
        </nav>
      </div>
    </dialog>
    <SearchDialog open={commandRoute === routeKey} close={() => setCommandRoute(undefined)} />
  </div>;
}

function App() {
  const [state, setState] = useState<{ account?: User; setup: boolean; tokenRequired: boolean }>();
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const navigate = useNavigate();
  useEffect(() => {
    const controller = new AbortController();
    async function boot() {
      try {
        const result = await api<{ required: boolean; tokenRequired: boolean }>('/api/setup', { signal: controller.signal });
        let account: User | undefined;
        if (!result.required) {
          try { account = await api<User>('/api/auth/me', { signal: controller.signal }); }
          catch (error) { if (!(error instanceof ApiError && error.status === 401)) throw error; }
        }
        if (!controller.signal.aborted) { setError(''); setState({ account, setup: result.required, tokenRequired: result.tokenRequired }); }
      } catch (error) { if (!controller.signal.aborted) setError(errorText(error)); }
    }
    void boot();
    const expire = () => setState(current => current ? { ...current, account: undefined } : current);
    window.addEventListener('nova:session-expired', expire);
    return () => { controller.abort(); window.removeEventListener('nova:session-expired', expire); };
  }, [revision]);
  async function logout() {
    await api('/api/auth/logout', { method: 'POST' });
    setState({ setup: false, tokenRequired: false });
    navigate('/', { replace: true });
  }
  if (error) return <main className="app-message"><Brand /><Message retry={() => setRevision(value => value + 1)}>{error}</Message></main>;
  if (!state) return <main className="app-message"><Brand /><Skeleton /></main>;
  return state.account ? <Shell key={state.account.id} account={state.account} update={() => setRevision(value => value + 1)}
    changeAccount={account => setState(current => current && { ...current, account })} logout={logout} /> :
    <Auth setup={state.setup} tokenRequired={state.tokenRequired} onLogin={account => setState({ account, setup: false, tokenRequired: false })} />;
}

createRoot(document.getElementById('root')!).render(<StrictMode><ErrorBoundary><BrowserRouter><ScrollTop /><App /><OpeningIntro /></BrowserRouter></ErrorBoundary></StrictMode>);
