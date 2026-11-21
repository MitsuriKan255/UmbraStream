import { ArrowDown, ArrowUp, Check, Database, FolderOpen, FolderSearch, Images, Scan, SlidersHorizontal } from 'lucide-react';
import { useState, type FormEvent, type ReactNode } from 'react';
import { defaultLibraryOptions, episodeImageSources, episodeSources, imageSources, metadataSources,
  type Library, type LibraryKind, type LibraryOptions } from '../../../../../packages/shared';
import { LibraryIcon, Message } from '../../components/ui';
import { libraryLabels } from '../../lib/format';
import { FolderPicker } from './FolderPicker';

const tabs = [
  { id: 'general', title: 'Carpetas', icon: FolderOpen }, { id: 'scan', title: 'Escaneo', icon: Scan },
  { id: 'metadata', title: 'Metadatos', icon: Database }, { id: 'art', title: 'Imágenes', icon: Images }
] as const;
type Section = typeof tabs[number]['id'];
const providers: Record<string, string> = { tmdb: 'TMDB', imdb: 'IMDb local', anilist: 'AniList', tvmaze: 'TVmaze', fanart: 'Fanart.tv' };
const languages = [['es', 'Español'], ['en', 'Inglés'], ['ja', 'Japonés'], ['fr', 'Francés'], ['de', 'Alemán'], ['it', 'Italiano'],
  ['pt', 'Portugués'], ['ca', 'Catalán'], ['ko', 'Coreano'], ['zh', 'Chino']] as const;
const regions = [['ES', 'España'], ['MX', 'México'], ['AR', 'Argentina'], ['US', 'Estados Unidos'], ['GB', 'Reino Unido'],
  ['JP', 'Japón'], ['FR', 'Francia'], ['DE', 'Alemania'], ['IT', 'Italia'], ['PT', 'Portugal'], ['BR', 'Brasil'], ['KR', 'Corea del Sur'], ['CN', 'China']] as const;
const parsePaths = (value: string) => [...new Set(value.split(/\r?\n/).map(path => path.trim()).filter(Boolean))];

function Option({ checked, set, children, help }: { checked: boolean; set: (value: boolean) => void; children: ReactNode; help?: string }) {
  return <label className="library-option">
    <span><strong>{children}</strong>{help && <small>{help}</small>}</span>
    <input type="checkbox" checked={checked} onChange={event => set(event.target.checked)} />
  </label>;
}

function Rank<T extends string>({ title, allowed, custom, onChange }: {
  title: string; allowed: readonly T[]; custom?: T[] | null; onChange: (sources: T[] | null) => void;
}) {
  const enabled = custom ?? allowed;
  const order = [...enabled, ...allowed.filter(name => !enabled.includes(name))];
  const move = (index: number, offset: number) => {
    const next = [...enabled];
    [next[index], next[index + offset]] = [next[index + offset], next[index]];
    onChange(next);
  };
  return <fieldset className="library-rank">
    <legend>{title}</legend>
    <div className="library-rank-heading"><small>Los primeros proveedores tienen prioridad.</small>
      <button type="button" className="button secondary compact" disabled={custom == null} onClick={() => onChange(null)}>Restaurar orden</button>
    </div>
    {order.map((name, index) => {
      const active = enabled.includes(name);
      return <div className="library-rank-row" key={name}>
        <label><input type="checkbox" checked={active} onChange={event =>
          onChange(event.target.checked ? [...enabled, name] : enabled.filter(value => value !== name))} />
          <span>{providers[name]}</span></label>
        {active && <div className="library-rank-actions">
          <button type="button" className="icon-button" aria-label={'Subir ' + providers[name]} disabled={index === 0} onClick={() => move(index, -1)}><ArrowUp size={15} /></button>
          <button type="button" className="icon-button" aria-label={'Bajar ' + providers[name]} disabled={index + 1 >= enabled.length}
            onClick={() => move(index, 1)}><ArrowDown size={15} /></button>
        </div>}
      </div>;
    })}
  </fieldset>;
}

function Priority({ value, set, remote, local }: {
  value: LibraryOptions['metadataPriority']; set: (priority: LibraryOptions['metadataPriority']) => void; remote: string; local: string;
}) {
  return <label>Prioridad de las fuentes<select value={value} onChange={event => set(event.target.value as LibraryOptions['metadataPriority'])}>
    <option value="inherit">Usar el ajuste del servidor</option><option value="local">{local}</option><option value="provider">{remote}</option>
  </select></label>;
}

export function LibraryForm({ item, save, cancel, busy }: { item?: Library; save: (body: unknown) => void; cancel: () => void; busy: boolean }) {
  const [section, setSection] = useState<Section>('general');
  const [kind, setKind] = useState<LibraryKind>(item?.kind ?? 'movie');
  const [name, setName] = useState(item?.name ?? '');
  const [pathText, setPathText] = useState(item?.roots?.map(root => root.path).join('\n') ?? '');
  const [search, setSearch] = useState(false);
  const [error, setError] = useState('');
  const [language, setLanguage] = useState((item?.language ?? 'es-ES').split('-')[0]);
  const [region, setRegion] = useState((item?.language ?? 'es-ES').split('-')[1] ?? '');
  const [external, setExternal] = useState(item?.externalMetadata ?? true);
  const [options, setOptions] = useState(() => ({ ...defaultLibraryOptions, ...item?.options }));
  const field = <K extends keyof LibraryOptions>(key: K, value: LibraryOptions[K]) => setOptions(current => ({ ...current, [key]: value }));
  const paths = parsePaths(pathText);
  const video = kind === 'movie' || kind === 'show';
  const sections = tabs.filter(tab => tab.id === 'general' || tab.id === 'scan' || (tab.id === 'metadata' && kind !== 'photo') ||
    (tab.id === 'art' && kind !== 'photo'));
  const movieProviders = metadataSources.filter(source => kind === 'show' || source !== 'tvmaze');
  const movieImages = imageSources.filter(source => kind === 'show' || source !== 'tvmaze');

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // Sin nombre se usa el del tipo, que es lo que muestra el campo.
    const finalName = name.trim() || libraryLabels[kind];
    if (!paths.length || paths.length > 50) {
      setSection('general');
      setError('Añade entre una y 50 carpetas.');
      return;
    }
    if (!Number.isInteger(options.interval) || options.interval < -1 || options.interval > 10080) {
      setSection('scan'); setError('El intervalo debe estar entre 1 y 10080 minutos.'); return;
    }
    if (kind === 'show' && !options.specialsName.trim()) {
      setSection('scan'); setError('Escribe un nombre para la temporada de especiales.'); return;
    }
    setError('');
    const unchanged = item && JSON.stringify(paths) === JSON.stringify(item.roots?.map(root => root.path));
    save({ name: finalName, kind, language: language + (region ? '-' + region : ''), externalMetadata: external,
      options, ...(!unchanged ? { roots: paths } : {}) });
  }

  return <form className="library-editor" onSubmit={submit} noValidate>
    <div className="library-editor-header">
      <div><span className="library-section-icon"><LibraryIcon kind={kind} size={24} /></span>
        <div><h3>{name.trim() || libraryLabels[kind]}</h3><p>{item ? 'Configuración de biblioteca' : 'Configura el contenido y cómo se incorporará al catálogo.'}</p></div>
      </div>
      <span className="library-folder-count"><FolderOpen size={16} /> {paths.length} {paths.length === 1 ? 'carpeta' : 'carpetas'}</span>
    </div>
    <nav className="library-editor-nav" aria-label="Secciones de configuración de la biblioteca">
      {sections.map(({ id, title, icon: Icon }) => <button type="button" key={id} onClick={() => { setSection(id); setError(''); }}
        aria-pressed={section === id}><Icon size={17} /> {title}</button>)}
    </nav>
    <fieldset className="library-editor-fields" disabled={busy}>
      <legend className="visually-hidden">{sections.find(tab => tab.id === section)?.title}</legend>
      {section === 'general' && <>
        <fieldset className="library-kind-group">
          <legend>Tipo de biblioteca</legend>
          <div className="library-kind-options">
            {(Object.entries(libraryLabels) as [LibraryKind, string][]).map(([value, label]) =>
              <label className="library-kind-card" key={value}>
                <input className="visually-hidden" type="radio" name="kind" value={value} checked={kind === value} onChange={() => setKind(value)} />
                <span className="library-kind-icon" aria-hidden="true"><LibraryIcon kind={value} size={21} /></span>
                <strong>{label}</strong>
                <span className="library-kind-check" aria-hidden="true"><Check size={13} strokeWidth={2.7} /></span>
              </label>)}
          </div>
        </fieldset>
        <label className="library-editor-field">Nombre de la biblioteca
          <input name="name" maxLength={100} placeholder={libraryLabels[kind]} value={name}
            onChange={event => setName(event.target.value)} />
        </label>
        {item && kind !== item.kind && <div className="notice">Cambiar el tipo vuelve a crear el catálogo de esta biblioteca.</div>}
        <section className="library-path-box">
          <div className="library-path-toolbar">
            <div><span className="library-path-icon"><FolderOpen size={19} /></span><label htmlFor="library-paths">Carpetas del servidor</label></div>
            <button type="button" className="button secondary compact" onClick={() => setSearch(true)}><FolderSearch size={17} /> Explorar carpetas</button>
          </div>
          <textarea id="library-paths" name="roots" rows={Math.max(3, Math.min(paths.length, 6))} value={pathText}
            onChange={event => setPathText(event.target.value)} placeholder="/ruta/absoluta/a/tu/biblioteca" />
          <small>Pega una ruta absoluta por línea o selecciona las carpetas desde el explorador. Se incluyen sus subcarpetas.</small>
          {item && <small>Usa «Reubicar carpeta» si has movido archivos ya indexados y quieres conservar su actividad.</small>}
        </section>
      </>}
      {section === 'scan' && <div className="form-stack">
        <label>Escaneo programado<select value={options.interval === -1 || options.interval === 0 ? options.interval : 'custom'}
          onChange={event => field('interval', event.target.value === 'custom' ? 60 : Number(event.target.value))}>
          <option value="-1">Usar el intervalo del servidor</option><option value="0">Solo escaneo manual</option><option value="custom">Intervalo personalizado</option>
        </select></label>
        {options.interval > 0 && <label>Minutos entre escaneos<input type="number" value={options.interval} min={1} max={10080}
          onChange={event => field('interval', Number(event.target.value) || 1)} /></label>}
        <Option checked={options.watch} set={value => field('watch', value)} help="Programa un escaneo tras detectar cambios en sistemas de archivos compatibles.">
          Vigilar cambios en las carpetas
        </Option>
        {video && <Option checked={options.merge} set={value => field('merge', value)} help="Agrupa las coincidencias nuevas al terminar el escaneo.">
          {kind === 'show' ? 'Agrupar series y episodios coincidentes' : 'Agrupar versiones de la misma película'}
        </Option>}
        {kind === 'show' && <label>Nombre de la temporada de especiales<input value={options.specialsName} maxLength={60}
          onChange={event => field('specialsName', event.target.value)} /></label>}
      </div>}
      {section === 'metadata' && <div className="form-stack">
        <Option checked={options.readNfo} set={value => field('readNfo', value)} help="Reconoce metadatos locales compatibles con Jellyfin.">Leer archivos NFO</Option>
        <Option checked={external} set={setExternal} help="Usa los proveedores activados en Administración → Metadatos.">Consultar proveedores externos</Option>
        {video && <>
          <div className="form-columns">
            <label>Idioma de metadatos<select value={language} onChange={event => setLanguage(event.target.value)}>
              {!languages.some(([value]) => value === language) && <option value={language}>{language}</option>}
              {languages.map(([value, label]) => <option value={value} key={value}>{label}</option>)}
            </select></label>
            <label>País o región<select value={region} onChange={event => setRegion(event.target.value)}>
              <option value="">Sin preferencia</option>
              {region && !regions.some(([value]) => value === region) && <option value={region}>{region}</option>}
              {regions.map(([value, label]) => <option value={value} key={value}>{label}</option>)}
            </select></label>
          </div>
          <Option checked={options.embeddedTitles} set={value => field('embeddedTitles', value)}
            help="Si faltan metadatos, usa el título integrado antes que el nombre del archivo.">Preferir títulos integrados</Option>
          {kind === 'show' && <Option checked={options.embeddedEpisodes} set={value => field('embeddedEpisodes', value)}
            help="Reconoce los números de temporada y episodio integrados si el NFO carece de ellos.">Usar numeración integrada</Option>}
        </>}
        {video && external && <>
          <Priority value={options.metadataPriority} set={value => field('metadataPriority', value)} remote="Primero los proveedores" local="Primero los NFO" />
          <Rank title={kind === 'show' ? 'Proveedores de series' : 'Proveedores de películas'} allowed={movieProviders}
            custom={options.metadataSources?.filter(source => movieProviders.includes(source)) ?? null} onChange={value => field('metadataSources', value)} />
          {kind === 'show' && <Rank title="Proveedores de episodios" allowed={episodeSources} custom={options.episodeSources}
            onChange={value => field('episodeSources', value)} />}
        </>}
        {kind === 'music' && <>
          {external && <Option checked={options.musicbrainz} set={value => field('musicbrainz', value)}>Completar álbumes con MusicBrainz</Option>}
          <Option checked={options.multiArtists} set={value => field('multiArtists', value)}
            help="Usa la etiqueta ARTISTS para mostrar los artistas de la pista cuando está disponible.">Preferir la etiqueta ARTISTS</Option>
          <label>Separadores de géneros<input value={options.genreSeparators} maxLength={15} placeholder="Ejemplo ;/"
            onChange={event => field('genreSeparators', event.target.value)} /><small>Cada carácter introducido separa un género.</small></label>
        </>}
      </div>}
      {section === 'art' && <div className="form-stack">
        {kind === 'music' ? <Option checked={options.embeddedCover} set={value => field('embeddedCover', value)}
          help="Extrae la portada del archivo de audio cuando el álbum carece de una imagen local.">Usar carátulas integradas en el audio</Option> : <>
        <Option checked={options.frameFallback} set={value => field('frameFallback', value)}
          help="Si faltan imágenes, usa un fotograma del archivo como portada o vista previa.">Generar imágenes a partir del vídeo</Option>
        {external ? <>
          <Priority value={options.artworkPriority} set={value => field('artworkPriority', value)} remote="Primero las imágenes de proveedores" local="Primero las imágenes de la carpeta" />
          <Rank title={kind === 'show' ? 'Imágenes de series' : 'Imágenes de películas'} allowed={movieImages}
            custom={options.imageSources?.filter(source => movieImages.includes(source)) ?? null} onChange={value => field('imageSources', value)} />
          {kind === 'show' && <Rank title="Imágenes de episodios" allowed={episodeImageSources} custom={options.episodeImageSources}
            onChange={value => field('episodeImageSources', value)} />}
        </> : <div className="notice">Esta biblioteca usa imágenes locales. Puedes activar los proveedores externos en Metadatos.</div>}
        <div className="library-art-note"><SlidersHorizontal size={17} />
          <small>UmbraStream reconoce archivos como <code>poster.jpg</code>, <code>fanart.jpg</code> y <code>clearlogo.png</code>. Las imágenes elegidas a mano conservan su prioridad.</small>
        </div>
        </>}
      </div>}
    </fieldset>
    {error && <Message>{error}</Message>}
    <div className="library-editor-footer">
      <button className="button secondary" type="button" onClick={cancel} disabled={busy}>Cancelar</button>
      <button className="button primary" disabled={busy}>{item ? 'Guardar biblioteca' : 'Crear y escanear'}</button>
    </div>
    {search && <FolderPicker added={paths} initial={paths.at(-1) ?? ''} dismiss={() => setSearch(false)}
      select={path => { setPathText([...paths, path].join('\n')); setSearch(false); }} />}
  </form>;
}
