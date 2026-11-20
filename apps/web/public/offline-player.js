const accountKey = 'nova:offline:account';
const prefix = 'nova:offline:item:';
const library = document.getElementById('library');
const player = document.getElementById('player');
const video = document.getElementById('video');
const title = document.getElementById('player-title');
const status = document.getElementById('connection');
let current;
let urls = [];
let lastSave = 0;

function downloads() {
  const owner = localStorage.getItem(accountKey);
  if (!owner) return [];
  return Object.keys(localStorage).filter(key => key.startsWith(prefix)).flatMap(key => {
    try {
      const row = JSON.parse(localStorage.getItem(key));
      return row?.owner === owner ? [row] : [];
    } catch { return []; }
  }).sort((a, b) => b.savedAt - a.savedAt);
}
async function folder() {
  return (await navigator.storage.getDirectory()).getDirectoryHandle('novastream-downloads');
}
function unmount() {
  current = undefined;
  video.pause();
  video.removeAttribute('src');
  video.querySelector('track')?.remove();
  video.load();
  for (const url of urls) URL.revokeObjectURL(url);
  urls = [];
  player.hidden = true;
}
function position(ended = false) {
  if (!current || !Number.isFinite(video.duration) || video.currentTime <= 0) return;
  current = { ...current, position: video.currentTime, duration: video.duration, completed: ended,
    savedAt: Date.now(), synced: false };
  localStorage.setItem(prefix + current.id, JSON.stringify(current));
}
async function play(row) {
  position();
  unmount();
  try {
    const files = await folder();
    const movie = await (await files.getFileHandle(row.id + '.mp4')).getFile();
    const url = URL.createObjectURL(movie);
    urls.push(url);
    if (row.hasCaption) {
      const text = await (await files.getFileHandle(row.id + '.vtt')).getFile();
      const path = URL.createObjectURL(text);
      urls.push(path);
      const track = document.createElement('track');
      track.kind = 'subtitles';
      track.label = row.caption || 'Subtítulos';
      track.srclang = 'und';
      track.default = true;
      track.src = path;
      video.append(track);
    }
    current = row;
    title.textContent = row.title;
    player.hidden = false;
    video.addEventListener('loadedmetadata', () => {
      if (current?.id !== row.id) return;
      if (!row.completed && row.position > 3 && row.position < video.duration - 1) video.currentTime = row.position;
      void video.play().catch(() => undefined);
    }, { once: true });
    video.src = url;
  } catch {
    unmount();
    status.textContent = 'El archivo guardado ya no está disponible en este navegador.';
  }
}
async function remove(row) {
  if (current?.id === row.id) unmount();
  const files = await folder().catch(() => null);
  await files?.removeEntry(row.id + '.mp4').catch(() => undefined);
  await files?.removeEntry(row.id + '.vtt').catch(() => undefined);
  localStorage.removeItem(prefix + row.id);
  render();
}
function render() {
  library.replaceChildren();
  const rows = downloads();
  if (!rows.length) {
    const empty = document.createElement('p');
    empty.textContent = 'Aún no tienes vídeos guardados para este perfil.';
    library.append(empty);
    return;
  }
  for (const row of rows) {
    const item = document.createElement('li');
    const label = document.createElement('div');
    const name = document.createElement('strong');
    const info = document.createElement('small');
    name.textContent = row.title;
    info.textContent = [row.audio, row.caption, row.completed ? 'Visto' : row.position > 3 ? 'Minuto ' + Math.floor(row.position / 60) : 'Lista para reproducir']
      .filter(Boolean).join(' · ');
    label.append(name, info);
    const start = document.createElement('button');
    start.textContent = row.position > 3 && !row.completed ? 'Continuar' : 'Reproducir';
    start.onclick = () => { void play(row); };
    const trash = document.createElement('button');
    trash.textContent = 'Quitar del dispositivo';
    trash.onclick = () => { void remove(row); };
    item.append(label, start, trash);
    library.append(item);
  }
}

async function sync() {
  status.textContent = navigator.onLine ? 'Conectado' : 'Modo sin conexión';
  if (!navigator.onLine) return;
  try {
    const account = await fetch('/api/auth/me').then(response => response.ok ? response.json() : null);
    if (!account || account.id !== localStorage.getItem(accountKey)) return;
    for (const row of downloads().filter(item => !item.synced)) {
      const response = await fetch('/api/me/progress/' + row.mediaId, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ version: row.sourceId, position: row.position, duration: row.duration, recordedAt: row.savedAt, completed: !!row.completed }) });
      const item = JSON.parse(localStorage.getItem(prefix + row.id) || 'null');
      if (response.ok && item?.savedAt === row.savedAt) localStorage.setItem(prefix + row.id, JSON.stringify({ ...item, synced: true }));
    }
  } catch { status.textContent = 'Sin conexión con el servidor. El progreso está guardado en este dispositivo.'; }
}
video.addEventListener('timeupdate', () => {
  if (!video.paused && Date.now() - lastSave > 4000) { lastSave = Date.now(); position(); }
});
video.addEventListener('pause', () => { if (!video.ended) position(); });
video.addEventListener('ended', () => { position(true); render(); void sync(); });
window.addEventListener('online', sync);
window.addEventListener('offline', sync);
window.addEventListener('pagehide', () => { if (!video.ended) position(); });
render();
void sync();
