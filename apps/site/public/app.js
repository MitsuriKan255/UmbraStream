const ES = {"tlegal": "Privacidad y términos", "tissue": "Informar de un problema", "tq1": "Si macOS no deja abrir las apps, ejecuta este comando en Terminal:", "tq2": "Si macOS no deja abrir las apps, ejecuta este comando en Terminal:", "tqc1": "Copiar", "tqc2": "Copiar", "tother": "Otros", "t0": "Funciones", "t1": "Las apps", "t2": "Descargar", "t3": "Preguntas", "t4": "Descargar", "t5": "Gratis · Open source · Autoalojado", "t6": "Tu biblioteca multimedia,<br><em>en tu propio servidor.</em>", "t7": "UmbraStream organiza tus películas, series, música y fotos y las reproduce en cualquier pantalla de tu casa, con un reproductor nativo que decodifica con la gráfica de tu equipo.", "t8": "Ver en GitHub", "t9": "Funciones", "t10": "Un servidor multimedia completo.", "t11": "Sin cuentas en la nube ni anuncios. Tus archivos se quedan en tu equipo y tú decides quién tiene acceso.", "t12": "Bibliotecas ordenadas", "t13": "Películas, series, música y fotos con carátulas, sinopsis y temporadas, a partir de tus carpetas.", "t14": "Continuar viendo", "t15": "Cada cuenta guarda su progreso. Empieza en el Mac y sigue en el ordenador del salón.", "t16": "Aceleración por GPU", "t17": "El Player reproduce el archivo original con mpv: VideoToolbox en Mac y d3d11va en Windows.", "t18": "Audio y subtítulos", "t19": "Todas las pistas del archivo, también subtítulos ASS y PGS, y recuerda tu elección por serie.", "t20": "Cuentas y perfiles", "t21": "Una cuenta para cada persona de casa, con su lista, sus favoritos y su historial.", "t22": "Se actualiza solo", "t23": "Las dos apps te avisan de cada versión nueva y se actualizan con un clic, sin perder nada.", "t24": "Las apps", "t25": "Un servidor en casa.<br>Un reproductor en cada pantalla.", "t26": "Para el equipo que guarda tus archivos", "t27": "Funciona desde la barra de menús o junto al reloj, escanea tus carpetas y sirve tu biblioteca a tu red local.", "t28": "Biblioteca y metadatos automáticos", "t29": "Copias de seguridad y restauración", "t30": "Importa tus datos desde Jellyfin", "t31": "Para ver desde cualquier ordenador", "t32": "Se conecta a tu servidor y reproduce con mpv dentro de la propia ventana, con controles propios.", "t33": "Reproductor nativo con aceleración por GPU", "t34": "Varios servidores guardados", "t35": "Siguiente episodio y pantalla completa", "t36": "Descargar", "t37": "Descarga UmbraStream.", "t38": "Un instalador por sistema con las dos apps. Durante la instalación eliges cuáles instalar.", "t39": "Detectado en tu equipo", "t40": "Preguntas frecuentes", "t41": "Preguntas frecuentes.", "t42": "¿Cuánto cuesta?", "t43": "Nada. UmbraStream es gratis y de código abierto, sin suscripciones ni anuncios, y funciona sin conexión a servicios externos. Si quieres apoyarlo, las donaciones en <a href=\"https://ko-fi.com/mitsurikan255\" rel=\"noopener\">Ko-fi</a> son opcionales.", "t44": "¿Antes se llamaba NovaStream?", "t45": "Sí. Desde la versión 0.6.0 se llama UmbraStream. Si ya lo tenías instalado, se actualiza solo y conserva tus cuentas, bibliotecas y progreso.", "t46": "¿Necesito un ordenador encendido siempre?", "t47": "El equipo con UmbraStream Server tiene que estar encendido mientras veas algo. Puede ser tu Mac, un PC o un mini PC en el salón.", "t48": "¿Puedo verlo desde el móvil o la tele?", "t49": "Sí, desde el navegador de cualquier dispositivo de tu red. En Mac y Windows, UmbraStream Player añade el reproductor nativo con aceleración por GPU.", "t50": "¿Por qué Windows o macOS muestran un aviso al abrirlo?", "t51": "Las apps todavía no llevan firma de un desarrollador registrado. En Windows pulsa «Más información» y «Ejecutar de todas formas»; en Mac, el instalador lo explica paso a paso.", "t52": "Servidor multimedia personal de código abierto · Licencia MIT.", "t53": "Todas las versiones", "tdl": "Descargar", "tsrc": "Código fuente", "tcon": "Contribuir", "tqc3": "Copiar", "tos0": "Open source", "tos1": "Open source", "tos2": "Código abierto, con licencia MIT.", "tos3": "Todo el código del servidor, la web y las dos apps nativas es público en GitHub. Revísalo, compílalo tú mismo, informa de fallos o propón mejoras.", "tos4": "Licencia MIT", "tos5": "Lee el código", "tos6": "Servidor en Node.js y TypeScript, web en React y apps nativas en Swift y C#.", "tos7": "Ver el repositorio →", "tos8": "Contribuye", "tos9": "Las incidencias y pull requests son bienvenidas. La guía para contribuir explica cómo preparar el proyecto.", "tos10": "Leer la guía →", "tos11": "Seguridad", "tos12": "Informa de vulnerabilidades en privado. Las actualizaciones se verifican con sumas SHA-256 antes de instalarse.", "tos13": "Política de seguridad →", "tos14": "Compilar desde el código", "tos15": "Necesitas Node.js 22.13 o posterior y FFmpeg. La guía de desarrollo explica cómo empaquetar las apps nativas.", "tos16": "¿UmbraStream es de código abierto?", "tos17": "Sí. Todo el código está en GitHub con licencia MIT. Puedes revisarlo, compilarlo, adaptarlo y contribuir.", "tks1": "Apoya el proyecto", "tks2": "UmbraStream es gratis. Si te resulta útil, puedes apoyar su desarrollo con una donación opcional en Ko-fi.", "tks3": "Apoyar en Ko-fi", "tdon": "Donar"};
const L = {
  en: { label: { mac: 'Download for macOS', windows: 'Download for Windows', other: 'View all releases' }, version: 'Version', available: 'Available for macOS and Windows', button: 'ES', aria: 'Español' },
  es: { label: { mac: 'Descargar para macOS', windows: 'Descargar para Windows', other: 'Ver todas las versiones' }, version: 'Versión', available: 'Disponible para macOS y Windows', button: 'EN', aria: 'English' }
};
const systems = {
  mac: { href: '/download/mac', key: 'mac',
    en: { title: 'UmbraStream for macOS', text: 'A .pkg installer that adds UmbraStream Server and UmbraStream Player to Applications.',
      note: 'Requires a Mac with Apple Silicon (M1 or later). Intel Macs can use the web app from a browser.',
      specs: [['System', 'macOS 13.5 or later'], ['Processor', 'Apple Silicon (M1, M2, M3, M4…)'], ['Format', '.pkg installer'], ['Includes', 'Server + Player']] },
    es: { title: 'UmbraStream para macOS', text: 'Un instalador .pkg que añade UmbraStream Server y UmbraStream Player a Aplicaciones.',
      note: 'Requiere un Mac con Apple Silicon (M1 o posterior). Los Mac con Intel pueden usar la web desde el navegador.',
      specs: [['Sistema', 'macOS 13.5 o posterior'], ['Procesador', 'Apple Silicon (M1, M2, M3, M4…)'], ['Formato', 'Instalador .pkg'], ['Incluye', 'Server + Player']] } },
  windows: { href: '/download/windows', key: 'windows',
    en: { title: 'UmbraStream for Windows', text: 'A per-user installer, no administrator rights required, with UmbraStream Server and UmbraStream Player.',
      note: 'Windows may show a SmartScreen warning the first time: choose “More info” and then “Run anyway”.',
      specs: [['System', 'Windows 11'], ['Processor', 'x64 (Intel or AMD)'], ['Format', '.exe installer'], ['Includes', 'Server + Player']] },
    es: { title: 'UmbraStream para Windows', text: 'Un instalador para tu usuario, sin permisos de administrador, con UmbraStream Server y UmbraStream Player.',
      note: 'Windows puede mostrar el aviso de SmartScreen la primera vez: pulsa «Más información» y «Ejecutar de todas formas».',
      specs: [['Sistema', 'Windows 11'], ['Procesador', 'x64 (Intel o AMD)'], ['Formato', 'Instalador .exe'], ['Incluye', 'Server + Player']] } },
  other: { href: 'https://github.com/MitsuriKan255/UmbraStream/releases', key: null,
    en: { title: 'Linux, mobile and TV', text: 'Install UmbraStream Server on a Mac or Windows PC and open the address it shows from the browser of any device on your network.',
      note: 'On Linux and NAS devices it can run with Docker or be built from the open-source code.',
      specs: [['Phone and tablet', 'Browser'], ['Smart TV', 'TV browser'], ['Linux', 'Browser or Docker'], ['Requirement', 'A server on your network']] },
    es: { title: 'Linux, móvil y tele', text: 'Instala UmbraStream Server en un Mac o un PC con Windows y abre la dirección que te indica desde el navegador de cualquier dispositivo de tu red.',
      note: 'En Linux y NAS se puede ejecutar con Docker o compilar desde el código abierto.',
      specs: [['Móvil y tablet', 'Navegador'], ['Smart TV', 'Navegador de la tele'], ['Linux', 'Navegador o Docker'], ['Requisito', 'Un servidor en tu red']] } }
};
const EN = {};
for (const element of document.querySelectorAll('[data-t]')) EN[element.dataset.t] = element.innerHTML;
let lang = 'en';
try { if (localStorage.getItem('umbra-lang') === 'es') lang = 'es'; } catch {}
let latest = null;
const ua = navigator.userAgent;
const platform = (navigator.userAgentData?.platform || navigator.platform || '').toLowerCase();
const mobile = /iphone|ipad|android/i.test(ua) || (navigator.maxTouchPoints > 1 && /mac/.test(platform));
const detected = mobile ? 'other' : /mac/.test(platform) || /Mac OS X/.test(ua) ? 'mac' : /win/.test(platform) || /Windows/.test(ua) ? 'windows' : 'other';

function size(bytes) { return bytes ? Math.round(bytes / 1048576) + ' MB' : ''; }
function details(os) {
  const info = latest && systems[os].key ? latest[systems[os].key] : null;
  return [latest?.version && L[lang].version + ' ' + latest.version, size(info?.size)].filter(Boolean).join(' · ');
}
function show(os) {
  const system = { ...systems[os], ...systems[os][lang], label: L[lang].label[os] };
  for (const tab of document.querySelectorAll('.picker button')) tab.setAttribute('aria-selected', String(tab.dataset.os === os));
  document.getElementById('detected').hidden = os !== detected;
  document.getElementById('os-title').textContent = system.title;
  document.getElementById('os-text').textContent = system.text;
  document.getElementById('os-note').textContent = system.note;
  const actions = document.getElementById('os-actions');
  actions.innerHTML = '';
  const link = Object.assign(document.createElement('a'), { className: 'button primary', href: system.href });
  link.innerHTML = '<svg><use href="#down"/></svg>';
  link.append(system.label);
  actions.append(link);
  document.getElementById('panel-quarantine').hidden = os !== 'mac';
  const extra = details(os);
  if (extra) actions.append(Object.assign(document.createElement('span'), { className: 'meta', textContent: extra, style: 'align-self:center;margin:0' }));
  const specs = document.getElementById('specs');
  specs.innerHTML = '';
  for (const [name, value] of system.specs) {
    const row = document.createElement('div');
    row.append(Object.assign(document.createElement('dt'), { textContent: name }), Object.assign(document.createElement('dd'), { textContent: value }));
    specs.append(row);
  }
}
function hero() {
  const button = document.getElementById('hero-download');
  if (detected !== 'other') { button.href = systems[detected].href; button.querySelector('span').textContent = L[lang].label[detected]; }
  else button.querySelector('span').textContent = lang === 'es' ? 'Descargar UmbraStream' : 'Download UmbraStream';
  document.getElementById('hero-meta').textContent = detected === 'mac' ? 'macOS 13.5+ · Apple Silicon' + (details('mac') ? ' · ' + details('mac') : '')
    : detected === 'windows' ? 'Windows 11 · x64' + (details('windows') ? ' · ' + details('windows') : '') : L[lang].available;
}
function applyLanguage() {
  document.documentElement.lang = lang;
  for (const element of document.querySelectorAll('[data-t]')) element.innerHTML = (lang === 'es' ? ES : EN)[element.dataset.t];
  const toggle = document.getElementById('lang');
  toggle.textContent = L[lang].button; toggle.setAttribute('aria-label', L[lang].aria);
  document.title = lang === 'es' ? 'UmbraStream · Servidor multimedia personal' : 'UmbraStream · Personal media server';
  hero(); meta();
  show(document.querySelector('.picker [aria-selected="true"]')?.dataset.os ?? detected);
}
document.getElementById('lang').addEventListener('click', () => {
  lang = lang === 'es' ? 'en' : 'es';
  try { localStorage.setItem('umbra-lang', lang); } catch {}
  applyLanguage();
});
document.querySelector('.picker').addEventListener('click', event => { const tab = event.target.closest('button'); if (tab) show(tab.dataset.os); });
document.querySelector('.picker').addEventListener('keydown', event => {
  if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
  const tabs = [...document.querySelectorAll('.picker button')];
  const index = tabs.indexOf(document.activeElement);
  const next = tabs[(index + (event.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
  next.focus(); show(next.dataset.os);
});
document.getElementById('hero-quarantine').hidden = detected !== 'mac';
show(detected); applyLanguage();
function meta() {
  const stars = latest?.stars;
  document.getElementById('stars').textContent = Number.isSafeInteger(stars) ? '★ ' + stars : '';
  document.getElementById('oss-stars').textContent = Number.isSafeInteger(stars) ? '★ ' + stars + (lang === 'es' ? (stars === 1 ? ' estrella' : ' estrellas') : (stars === 1 ? ' star' : ' stars')) : '';
  document.getElementById('oss-version').textContent = latest?.version ? 'v' + latest.version : '';
}
fetch('/api/latest').then(response => response.ok ? response.json() : null).then(data => {
  if (!data?.version) return;
  latest = data; hero(); meta();
  show(document.querySelector('.picker [aria-selected="true"]').dataset.os);
}).catch(() => {});
const observer = 'IntersectionObserver' in window ? new IntersectionObserver(entries => {
  for (const entry of entries) if (entry.isIntersecting) { entry.target.classList.add('seen'); observer.unobserve(entry.target); }
}, { rootMargin: '0px 0px -8% 0px' }) : null;
for (const element of document.querySelectorAll('.reveal')) observer ? observer.observe(element) : element.classList.add('seen');
for (const button of document.querySelectorAll('.q-copy')) {
  button.addEventListener('click', async () => {
    const code = button.previousElementSibling;
    let copied = false;
    try { await navigator.clipboard.writeText(code.textContent); copied = true; }
    catch { const range = document.createRange(); range.selectNodeContents(code); getSelection().removeAllRanges(); getSelection().addRange(range); }
    if (!copied) return;
    const label = button.textContent;
    button.textContent = lang === 'es' ? 'Copiado' : 'Copied';
    setTimeout(() => { button.textContent = label; }, 1600);
  });
}
