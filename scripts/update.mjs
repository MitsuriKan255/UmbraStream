import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { access, copyFile, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { execFile, spawn } from 'node:child_process';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const repository = 'MitsuriKan255/UmbraStream-Downloads';
const releases = 'https://github.com/' + repository + '/releases';
const api = 'https://api.github.com/repos/' + repository + '/releases';
// Los nombres de los paquetes no cambian: las versiones ya instaladas los buscan así. «macOS-universal» solo incluye Apple Silicon.
const platform = {
  mac: { name: 'macOS-universal', files: ['UmbraStream.app'], id: 'local.novastream.portable' },
  windows: { name: 'Windows-x64', files: ['NovaStream.exe', 'runtime'] }
};
// UmbraStream Player instalado en el mismo equipo se actualiza junto con el servidor. Tiene además su propio actualizador,
// para los equipos donde solo está el Player.
const player = {
  mac: { name: 'Player-macOS', app: 'UmbraStream Player.app', id: 'local.novastream.player', binary: 'Contents/MacOS/NovaStreamPlayer' },
  windows: { name: 'Player-Windows-x64', exe: 'NovaStream Player.exe' }
};
const versionPattern = /^(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/;
const maximumDownload = 2 * 1024 ** 3;
const workPrefix = '.novastream-update-';
const run = promisify(execFile);
const exists = path => access(path).then(() => true, () => false);

function compare(left, right) {
  const parts = right.split('.').map(Number);
  for (const [index, number] of left.split('.').map(Number).entries()) {
    if (number !== parts[index]) return number - parts[index];
  }
  return 0;
}

function assetInfo(release, version, type, edition = platform[type].name) {
  const name = 'UmbraStream-' + version + '-' + edition + '.zip';
  const url = releases + '/download/v' + version + '/' + name;
  const asset = release.assets?.find(item => item.name === name && item.state === 'uploaded');
  if (!asset || asset.browser_download_url !== url || !/^sha256:[a-f0-9]{64}$/.test(asset.digest ?? '')) return null;
  if (!Number.isSafeInteger(asset.size) || asset.size < 1 || asset.size >= maximumDownload) return null;
  return { version, url, digest: asset.digest, size: asset.size, notes: String(release.body ?? '').slice(0, 3500) };
}

export function selectUpdate(items, current, type) {
  if (!versionPattern.test(current) || !Object.hasOwn(platform, type)) throw new Error('Versión de UmbraStream desconocida.');
  const versions = items.flatMap(release => {
    const version = typeof release?.tag_name === 'string' && release.tag_name.startsWith('v') ? release.tag_name.slice(1) : '';
    return release?.draft === false && versionPattern.test(version) ? [{ release, version }] : [];
  }).sort((a, b) => compare(b.version, a.version));
  if (!versions.length) return { state: 'unavailable' };
  const candidate = versions.find(item => compare(item.version, current) > 0 && assetInfo(item.release, item.version, type));
  if (candidate) return { state: 'available', ...assetInfo(candidate.release, candidate.version, type) };
  return { state: compare(versions[0].version, current) > 0 ? 'missing' : 'current' };
}

async function releaseList() {
  const response = await fetch(api + '?per_page=100', {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'UmbraStream-Updater' },
    signal: AbortSignal.timeout(15000)
  });
  if (response.status === 404) return null;
  if (response.status === 403 || response.status === 429) throw new Error('GitHub limitó las consultas. Inténtalo más tarde.');
  if (!response.ok) throw new Error('GitHub respondió con HTTP ' + response.status + '.');
  return response.json();
}

async function check(current, type, items) {
  items ??= await releaseList();
  return items ? selectUpdate(items, current, type) : { state: 'feed-unavailable' };
}

/** Dónde instala UmbraStream Player cada sistema, junto al servidor. */
export function playerLocation(target, type) {
  if (type === 'windows') return [join(dirname(dirname(target)), 'Player', player.windows.exe)];
  // Las copias que aún conservan el nombre anterior (NovaStream Player.app) también se actualizan; se renombran al abrirse.
  const names = [player.mac.app, 'NovaStream Player.app'];
  return [...new Set([dirname(target), '/Applications'].flatMap(folder => names.map(name => join(folder, name))))];
}

/** Paquete del Player publicado en la misma versión que el servidor. */
export function playerAsset(items, version, type) {
  const release = items.find(item => item?.draft === false && item.tag_name === 'v' + version);
  return release ? assetInfo(release, version, type, player[type].name) : null;
}

async function installedPlayerVersion(path, type) {
  if (type === 'windows') {
    const shell = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const { stdout } = await run(shell, ['-NoProfile', '-NonInteractive', '-Command', '(Get-Item -LiteralPath $args[0]).VersionInfo.ProductVersion', path],
      { timeout: 30000, windowsHide: true }).catch(() => ({ stdout: '' }));
    return stdout.trim().split('+')[0] || null;
  }
  const result = await run('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleShortVersionString', join(path, 'Contents', 'Info.plist')]).catch(() => null);
  return result?.stdout.trim() || null;
}

/** Descarga y verifica el Player si está instalado y es anterior. Un fallo aquí no impide actualizar el servidor. */
async function preparePlayer(target, type, items, version, work) {
  let path;
  for (const candidate of playerLocation(target, type)) if (await exists(candidate)) { path = candidate; break; }
  if (!path) return null;
  const installed = await installedPlayerVersion(path, type);
  if (installed && versionPattern.test(installed) && compare(installed, version) >= 0) return null;
  const asset = playerAsset(items, version, type);
  if (!asset) return null;
  const folder = join(work, 'player');
  await mkdir(folder);
  const archive = join(folder, 'player.zip');
  await download(asset, archive);
  const staged = join(folder, 'staged');
  await mkdir(staged);
  if (type === 'windows') {
    const tar = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe');
    const options = { timeout: 120000, maxBuffer: 8 * 1024 * 1024, windowsHide: true };
    const { stdout } = await run(tar, ['-tf', archive], options);
    for (const entry of stdout.split(/\r?\n/).filter(Boolean)) {
      if (![player.windows.exe, 'LICENSE', 'LEEME.txt'].includes(entry) && !/^Licencias\/([\w.-]+)?$/.test(entry)) throw new Error('El paquete del Player contiene una ruta inesperada.');
    }
    await run(tar, ['-xf', archive, '-C', staged, player.windows.exe], options);
    const exe = await readFile(join(staged, player.windows.exe));
    if (exe.length < 10 * 1048576 || exe.toString('latin1', 0, 2) !== 'MZ') throw new Error('El ejecutable del Player no es válido.');
  } else {
    await run('/usr/bin/ditto', ['-x', '-k', archive, staged], { timeout: 120000 });
    const app = join(staged, player.mac.app);
    await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', app], { timeout: 60000 });
    for (const [key, value] of [['CFBundleIdentifier', player.mac.id], ['CFBundleShortVersionString', version]]) {
      const result = await run('/usr/libexec/PlistBuddy', ['-c', 'Print :' + key, join(app, 'Contents', 'Info.plist')]);
      if (result.stdout.trim() !== value) throw new Error('El paquete del Player corresponde a otra app o versión.');
    }
  }
  await rm(archive);
  return { path, staged: join(staged, type === 'windows' ? player.windows.exe : player.mac.app) };
}

async function runningPlayers(path) {
  const result = await run('/usr/bin/pgrep', ['-f', join(path, player.mac.binary)]).catch(() => ({ stdout: '' }));
  return result.stdout.split('\n').map(Number).filter(pid => Number.isInteger(pid) && pid > 1);
}

/** Sustituye UmbraStream Player por la versión ya verificada. Si estaba abierto en el Mac, lo cierra y lo vuelve a abrir. */
export async function installPlayer({ path, staged }, type, backup) {
  if (type === 'windows') {
    // Windows deja renombrar un ejecutable abierto: la versión nueva se usa la próxima vez que se abra el Player,
    // que borra la copia «.anterior» al arrancar.
    const previous = path + '.anterior';
    await rm(previous, { force: true });
    await move(path, previous);
    try { await copyFile(staged, path); }
    catch (error) { await move(previous, path); throw error; }
    await rm(previous, { force: true }).catch(() => {});
    return;
  }
  const pids = await runningPlayers(path);
  for (const pid of pids) { try { process.kill(pid, 'SIGTERM'); } catch {} }
  for (const pid of pids) await waitForExit(pid, 10);
  const saved = join(backup, player.mac.app);
  await move(path, saved);
  try { await move(staged, path); }
  catch (error) { await move(saved, path); throw error; }
  await rm(saved, { recursive: true, force: true });
  if (pids.length) await run('/usr/bin/open', ['-a', path]).catch(() => {});
}

function installEntries(target, type, staged) {
  return platform[type].files.map(name => ({
    target: type === 'windows' ? join(dirname(target), name) : target,
    replacement: join(staged, name)
  }));
}

async function download(update, archive) {
  const response = await fetch(update.url, { signal: AbortSignal.timeout(900000) });
  if (!response.ok || !response.body || new URL(response.url).protocol !== 'https:') {
    await response.body?.cancel();
    throw new Error('No se pudo descargar la actualización.');
  }
  const hash = createHash('sha256');
  let size = 0;
  await pipeline(Readable.fromWeb(response.body), new Transform({
    transform(chunk, _encoding, done) {
      size += chunk.length;
      if (size > update.size) { done(new Error('El archivo supera el tamaño publicado.')); return; }
      hash.update(chunk);
      done(null, chunk);
    }
  }), createWriteStream(archive, { flags: 'wx', mode: 0o600 }));
  if (size !== update.size || 'sha256:' + hash.digest('hex') !== update.digest) {
    throw new Error('La descarga no coincide con la verificación SHA-256 de GitHub.');
  }
}

async function extract(archive, destination, type, expectedVersion) {
  if (type === 'windows') {
    const tar = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe');
    const options = { timeout: 120000, maxBuffer: 8 * 1024 * 1024, windowsHide: true };
    const { stdout } = await run(tar, ['-tf', archive], options);
    const publishedRoots = new Set(['NovaStream.exe', 'runtime', 'LICENSE', 'LEEME.txt']);
    for (const path of stdout.split(/\r?\n/).filter(Boolean)) {
      const [top, ...parts] = path.replace(/\/$/, '').split('/');
      if (!publishedRoots.has(top) || parts.some(value => !value || value === '.' || value === '..' || /[\\:]/.test(value))) {
        throw new Error('El paquete contiene una ruta inesperada.');
      }
    }
    await run(tar, ['-xf', archive, '-C', destination], options);
    await access(join(destination, 'NovaStream.exe'));
    await access(join(destination, 'runtime', 'bin', 'node.exe'));
  } else {
    await run('/usr/bin/ditto', ['-x', '-k', archive, destination], { timeout: 120000 });
    const app = join(destination, 'UmbraStream.app');
    await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', app], { timeout: 60000 });
    for (const [key, value] of [['CFBundleIdentifier', platform[type].id], ['CFBundleShortVersionString', expectedVersion]]) {
      const result = await run('/usr/libexec/PlistBuddy', ['-c', 'Print :' + key, join(app, 'Contents', 'Info.plist')]);
      if (result.stdout.trim() !== value) throw new Error('El paquete de macOS corresponde a otra edición o versión.');
    }
  }
  const runtime = type === 'windows' ? join(destination, 'runtime') : join(destination, 'UmbraStream.app', 'Contents', 'Resources', 'runtime');
  const { version } = JSON.parse(await readFile(join(runtime, 'package.json'), 'utf8'));
  if (version !== expectedVersion) throw new Error('La versión interna del paquete no coincide.');
}

// Borra las actualizaciones terminadas y las que quedaron a medias hace más de una hora.
async function cleanFinished(parent) {
  for (const entry of await readdir(parent, { withFileTypes: true })) {
    if (!entry.isDirectory() || !entry.name.startsWith(workPrefix)) continue;
    const folder = join(parent, entry.name);
    const abandoned = await stat(folder).then(info => Date.now() - info.mtimeMs > 3600000, () => false);
    if (abandoned || await exists(join(folder, 'finished'))) await rm(folder, { recursive: true, force: true }).catch(() => {});
  }
}

async function prepare(target, type, current, chosen, parentPid) {
  if (!Object.hasOwn(platform, type) || !isAbsolute(target) ||
      (type === 'windows' ? basename(target) !== 'NovaStream.exe' : !target.endsWith('.app'))) {
    throw new Error('La instalación de UmbraStream no tiene una ubicación compatible.');
  }
  const items = await releaseList();
  const update = await check(current, type, items);
  if (update.state !== 'available' || update.version !== chosen) {
    throw new Error('La publicación cambió. Vuelve a buscar actualizaciones.');
  }
  const parent = dirname(target);
  await cleanFinished(parent);
  const work = await mkdtemp(join(parent, workPrefix));
  const archive = join(work, 'update.zip');
  const staged = join(work, 'staged');
  try {
    await mkdir(staged);
    await download(update, archive);
    await extract(archive, staged, type, update.version);
    await rm(archive);
    const playerUpdate = await preparePlayer(target, type, items, update.version, work)
      .catch(error => writeFile(join(work, 'player-error.log'), error.message).then(() => null));
    const node = join(work, type === 'windows' ? 'node.exe' : 'node');
    const script = join(work, 'update.mjs');
    await copyFile(process.execPath, node);
    await copyFile(fileURLToPath(import.meta.url), script);
    await writeFile(join(work, 'plan.json'), JSON.stringify({ target, type, parentPid: Number(parentPid), player: playerUpdate }), { flag: 'wx' });
    return { work, node, script };
  } catch (error) {
    await rm(work, { recursive: true, force: true });
    throw error;
  }
}

function alive(pid) {
  if (!Number.isInteger(pid) || pid < 2) return false;
  try { process.kill(pid, 0); return true; }
  catch (error) { return error.code === 'EPERM'; }
}

async function waitForExit(pid, seconds) {
  const deadline = Date.now() + seconds * 1000;
  while (alive(pid) && Date.now() < deadline) await sleep(250);
  return !alive(pid);
}

function launch(target, type, args) {
  const child = type === 'windows'
    ? spawn(target, args, { cwd: dirname(target), detached: true, stdio: 'ignore' })
    : spawn('/usr/bin/open', ['-n', '-a', target, '--args', ...args], { detached: true, stdio: 'ignore' });
  return new Promise((ok, fail) => {
    child.once('error', fail);
    child.once(type === 'windows' ? 'spawn' : 'exit', code => {
      if (type === 'windows' || code === 0) { child.unref(); ok(); }
      else fail(new Error('macOS no pudo volver a abrir UmbraStream.'));
    });
  });
}

async function waitForServer(status) {
  const deadline = Date.now() + 420000;
  const initialDeadline = Date.now() + 20000;
  let pid;
  while (Date.now() < deadline) {
    const result = await readFile(status, 'utf8').then(JSON.parse).catch(() => null);
    if (result) {
      pid = result.pid;
      if (result.state === 'ready') return { ready: true, pid };
      if (result.state === 'failed' || !alive(pid)) return { ready: false, pid };
    } else if (Date.now() >= initialDeadline) break;
    await sleep(350);
  }
  return { ready: false, pid };
}

// En Windows, el antivirus o el indexador pueden tener abierto un archivo unos segundos después de cerrar
// UmbraStream. Se reintenta antes de dar la actualización por fallida.
async function move(from, to, attempts = process.platform === 'win32' ? 40 : 1) {
  for (let attempt = 1; ; attempt++) {
    try { return await rename(from, to); }
    catch (error) {
      if (attempt >= attempts || !['EPERM', 'EBUSY', 'EACCES'].includes(error.code)) throw error;
      await sleep(250);
    }
  }
}

export async function swapInstallation(entries, backup, startUpdated, retries) {
  const moved = [];
  try {
    for (const entry of entries) {
      const saved = join(backup, basename(entry.target));
      await move(entry.target, saved, retries);
      const step = { ...entry, saved, installed: false };
      moved.push(step);
      await move(entry.replacement, entry.target, retries);
      step.installed = true;
    }
    if (await startUpdated()) return true;
  } catch (error) {
    if (error.keepBackup) throw error;
  }
  for (const step of moved.reverse()) {
    if (step.installed) await move(step.target, step.replacement, retries);
    await move(step.saved, step.target, retries);
  }
  return false;
}

async function install(work) {
  const { target, type, parentPid, player: playerUpdate } = JSON.parse(await readFile(join(work, 'plan.json'), 'utf8'));
  if (!Object.hasOwn(platform, type) || dirname(target) !== dirname(work) || !basename(work).startsWith(workPrefix)) {
    throw new Error('La carpeta de actualización no coincide con la instalación.');
  }
  if (!await waitForExit(parentPid, 40)) throw new Error('UmbraStream no cerró el servidor a tiempo.');
  const status = join(work, 'launch.json');
  const backup = join(work, 'previous');
  await mkdir(backup);
  const entries = installEntries(target, type, join(work, 'staged'));
  const installed = await swapInstallation(entries, backup, async () => {
    await launch(target, type, ['--nova-update-status', status]);
    const result = await waitForServer(status);
    if (result.ready) return true;
    if (result.pid && !await waitForExit(result.pid, 20)) {
      throw Object.assign(new Error('La app actualizada sigue abierta. Se conservó la copia anterior en ' + backup), { keepBackup: true });
    }
    return false;
  });
  if (!installed) await launch(target, type, ['--nova-update-rollback']);
  // El Player solo se actualiza si el servidor nuevo arrancó bien. Un fallo deja el Player como estaba.
  if (installed && playerUpdate && playerLocation(target, type).includes(playerUpdate.path) && playerUpdate.staged.startsWith(work + (type === 'windows' ? '\\' : '/'))) {
    await installPlayer(playerUpdate, type, backup).catch(error => writeFile(join(work, 'player-error.log'), error.message));
  }
  await rm(backup, { recursive: true, force: true });
  await rm(join(work, 'staged'), { recursive: true, force: true });
  await writeFile(join(work, 'finished'), '');
  await rm(work, { recursive: true, force: true }).catch(() => {});
}

async function main() {
  const [mode, first, second, third, fourth, fifth] = process.argv.slice(2);
  if (mode === 'apply') {
    const work = resolve(first);
    await install(work).catch(error => writeFile(join(work, 'error.log'), error.message));
    return;
  }
  try {
    let result;
    if (mode === 'check') result = await check(first, second);
    else if (mode === 'prepare') result = await prepare(first, second, third, fourth, fifth);
    else throw new Error('Operación de actualización desconocida.');
    console.log(JSON.stringify(result));
  } catch (error) {
    console.log(JSON.stringify({ error: error.message === 'fetch failed' ? 'No se pudo contactar con GitHub.' : error.message }));
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
