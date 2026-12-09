#!/usr/bin/env node
// Prepara y publica una versión de UmbraStream.
//
//   npm run release -- bump 0.4.0      Cambia la versión en todos los archivos y añade su apartado a CHANGELOG.md y RELEASES.md.
//   npm run release                    Compila, empaqueta y verifica los ZIP en ../NovaInstaller (no publica nada).
//   npm run release -- --publish       Además sube el código y crea la release en el repositorio del proyecto (MitsuriKan255/UmbraStream).
//
// Opciones: --skip-tests, --prerelease, --check (compila y verifica sin tocar NovaInstaller ni publicar).
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { access, copyFile, cp, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { networkInterfaces } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { selectUpdate } from './update.mjs';
import { bundledFile, checkLicense, checkMacLibmpv, licenseFiles, prepareLibmpv, sha256 as fileSha256 } from './libmpv.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const installer = resolve(root, '..', 'NovaInstaller');
const cache = join(root, '.cache', 'release');
const downloadsRepo = 'MitsuriKan255/UmbraStream';
const nodeVersion = 'v26.13.1';
const dotnetChannel = '10.0';
const args = process.argv.slice(2);
const flag = name => args.includes(name);
const exists = path => access(path).then(() => true, () => false);
const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const placeholder = '- (describe los cambios)';
const englishPlaceholder = '- (describe the changes in English)';

const editions = [
  // Paquetes del actualizador automático. Las personas descargan los instaladores (.pkg y .exe) que se crean a partir de ellos.
  { key: 'mac', asset: 'macOS-universal', leeme: 'macos.txt', bundleId: 'local.novastream.portable', app: 'UmbraStream.app' },
  { key: 'player', asset: 'Player-macOS', leeme: 'player.txt', bundleId: 'local.novastream.player', app: 'UmbraStream Player.app' },
  { key: 'windows', asset: 'Windows-x64', leeme: 'windows.txt' },
  { key: 'winplayer', asset: 'Player-Windows-x64', leeme: 'player-windows.txt' }
];

function step(text) { console.log('\n▸ ' + text); }

function exec(command, list, options = {}) {
  return new Promise((ok, fail) => {
    const child = spawn(command, list, { cwd: root, stdio: options.capture ? ['ignore', 'pipe', 'inherit'] : 'inherit', env: { ...process.env, ...options.env } });
    let output = '';
    child.stdout?.on('data', chunk => { output += chunk; });
    child.once('error', fail);
    child.once('exit', code => code === 0 ? ok(output) : fail(new Error(command + ' ' + list.join(' ') + ' terminó con código ' + code)));
  });
}

// ---------- Versión ----------

const versionFiles = version => [
  ['package.json', new RegExp('("version": ")' + version.replaceAll('.', '\\.') + '"'), 1],
  ['package-lock.json', new RegExp('("version": ")' + version.replaceAll('.', '\\.') + '"', 'g'), 2],
  ['apps/windows/NovaStream.csproj', new RegExp('(<Version>)' + version.replaceAll('.', '\\.') + '<'), 1],
  ['apps/windows-setup/NovaStreamSetup.csproj', new RegExp('(<Version>)' + version.replaceAll('.', '\\.') + '<'), 1],
  ['apps/windows-player/NovaStreamPlayer.csproj', new RegExp('(<Version>)' + version.replaceAll('.', '\\.') + '<'), 1],
  ['apps/server/src/modules/integrations/jellyfin-client.ts', new RegExp('(Version=")' + version.replaceAll('.', '\\.') + '"', 'g'), 2],
  ['apps/server/tests/catalog.test.ts', new RegExp("(version: ')" + version.replaceAll('.', '\\.') + "'"), 1],
  ['apps/web/tests/flows.spec.ts', new RegExp("('Versión )" + version.replaceAll('.', '\\.') + "'"), 1]
];

async function currentVersion() {
  return JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).version;
}

// CHANGELOG.md es el historial en español; RELEASES.md tiene las notas en inglés que se publican en cada release.
async function changelogSection(version, file = 'CHANGELOG.md') {
  const text = await readFile(join(root, file), 'utf8');
  const match = text.match(new RegExp('^## ' + version.replaceAll('.', '\\.') + '\\s*\\n([\\s\\S]*?)(?=^## |(?![\\s\\S]))', 'm'));
  return match ? match[1].trim() : null;
}

async function checkVersion(version) {
  const problems = [];
  for (const [file, pattern, count] of versionFiles(version)) {
    const found = (await readFile(join(root, file), 'utf8')).match(pattern)?.length ?? 0;
    if (found < count) problems.push(file + ' no indica la versión ' + version);
  }
  const notes = await changelogSection(version);
  if (!notes) problems.push('CHANGELOG.md no tiene el apartado «## ' + version + '»');
  else if (notes.includes(placeholder)) problems.push('CHANGELOG.md aún tiene el texto de ejemplo en ' + version);
  const english = await changelogSection(version, 'RELEASES.md');
  if (!english) problems.push('RELEASES.md no tiene el apartado «## ' + version + '» con las notas en inglés');
  else if (english.includes(englishPlaceholder)) problems.push('RELEASES.md aún tiene el texto de ejemplo en ' + version);
  const updater = await readFile(join(root, 'scripts/update.mjs'), 'utf8');
  if (!updater.includes("'" + downloadsRepo + "'")) problems.push('scripts/update.mjs no consulta ' + downloadsRepo);
  if (problems.length) throw new Error('La versión no está lista:\n  - ' + problems.join('\n  - '));
  return english;
}

async function bump(next) {
  if (!versionPattern.test(next ?? '')) throw new Error('Indica la nueva versión, por ejemplo: npm run release -- bump 0.4.0');
  const previous = await currentVersion();
  if (next === previous) throw new Error('La versión ya es ' + next + '.');
  for (const [file, pattern, count] of versionFiles(previous)) {
    const path = join(root, file);
    const text = await readFile(path, 'utf8');
    let replaced = 0;
    const updated = text.replace(pattern, whole => replaced++ < count ? whole.replace(previous, next) : whole);
    if (replaced < count) throw new Error(file + ' no contiene la versión ' + previous + '.');
    await writeFile(path, updated);
  }
  const changelog = join(root, 'CHANGELOG.md');
  const text = await readFile(changelog, 'utf8');
  if (!await changelogSection(next)) {
    await writeFile(changelog, text.replace(/^## /m, '## ' + next + '\n\n' + placeholder + '\n\n## '));
  }
  const releases = join(root, 'RELEASES.md');
  const notes = await readFile(releases, 'utf8');
  if (!await changelogSection(next, 'RELEASES.md')) {
    await writeFile(releases, notes.replace(/^## /m, '## ' + next + '\n\n' + englishPlaceholder + '\n\n## '));
  }
  console.log('Versión cambiada de ' + previous + ' a ' + next + '. Escribe las novedades en CHANGELOG.md (español) y RELEASES.md (inglés) antes de publicar.');
}

// ---------- Descargas verificadas ----------

async function sha256(path, algorithm = 'sha256') {
  const hash = createHash(algorithm);
  await pipeline(createReadStream(path), hash);
  return hash.digest('hex');
}

async function fetchText(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(60000) });
  if (!response.ok) throw new Error('HTTP ' + response.status + ' en ' + url);
  return response.text();
}

async function fetchVerified(url, destination, expected, algorithm = 'sha256') {
  expected = expected.toLowerCase();
  if (await exists(destination) && await sha256(destination, algorithm) === expected) return destination;
  await mkdir(dirname(destination), { recursive: true });
  const partial = destination + '.part';
  const response = await fetch(url, { signal: AbortSignal.timeout(900000) });
  if (!response.ok || !response.body) throw new Error('HTTP ' + response.status + ' en ' + url);
  await pipeline(Readable.fromWeb(response.body), createWriteStream(partial));
  const actual = await sha256(partial, algorithm);
  if (actual !== expected) { await rm(partial, { force: true }); throw new Error('Suma SHA-256 incorrecta en ' + url); }
  await rename(partial, destination);
  return destination;
}

async function prepareDownloads(target) {
  await mkdir(target, { recursive: true });
  const store = join(cache, 'downloads');
  const sums = Object.fromEntries((await fetchText('https://nodejs.org/dist/' + nodeVersion + '/SHASUMS256.txt'))
    .trim().split('\n').map(line => line.trim().split(/\s+/).reverse()));
  for (const name of ['darwin-arm64.tar.gz', 'win-x64.zip']) {
    const file = 'node-' + nodeVersion + '-' + name;
    if (!sums[file]) throw new Error('Node.js no publica ' + file);
    const archive = await fetchVerified('https://nodejs.org/dist/' + nodeVersion + '/' + file, join(store, file), sums[file]);
    if (file.endsWith('.zip')) await exec('/usr/bin/ditto', ['-x', '-k', archive, target]);
    else await exec('/usr/bin/tar', ['-xzf', archive, '-C', target]);
  }

  const engines = JSON.parse(await readFile(join(root, 'node_modules/@prisma/engines-version/package.json'), 'utf8')).prisma.enginesVersion;
  for (const [platform, file] of [['windows', 'query_engine.dll.node']]) {
    const base = 'https://binaries.prisma.sh/all_commits/' + engines + '/' + platform + '/' + file;
    const zipped = (await fetchText(base + '.gz.sha256')).trim().split(/\s+/)[0];
    const plain = (await fetchText(base + '.sha256')).trim().split(/\s+/)[0];
    const archive = await fetchVerified(base + '.gz', join(store, 'prisma-' + engines + '-' + platform + '-' + file + '.gz'), zipped);
    const data = gunzipSync(await readFile(archive));
    if (createHash('sha256').update(data).digest('hex') !== plain) throw new Error('Motor de Prisma no verificado: ' + file);
    await writeFile(join(target, file), data);
  }

  // El SDK de .NET se usa solo para compilar NovaStream.exe; no se instala en el sistema.
  const metadata = JSON.parse(await fetchText('https://builds.dotnet.microsoft.com/dotnet/release-metadata/' + dotnetChannel + '/releases.json'));
  const release = metadata.releases.find(item => item.sdk?.version === metadata['latest-sdk']);
  const rid = 'osx-' + (process.arch === 'arm64' ? 'arm64' : 'x64');
  const sdk = release?.sdk.files.find(file => file.rid === rid && file.name.endsWith('.tar.gz'));
  if (!sdk || !/^[a-f0-9]{128}$/i.test(sdk.hash)) throw new Error('No se encontró el SDK de .NET ' + dotnetChannel + ' para ' + rid + '.');
  const archive = await fetchVerified(sdk.url, join(store, 'dotnet-sdk-' + metadata['latest-sdk'] + '-' + rid + '.tar.gz'), sdk.hash, 'sha512');
  await mkdir(join(target, 'dotnet'), { recursive: true });
  await exec('/usr/bin/tar', ['-xzf', archive, '-C', join(target, 'dotnet')]);
}

// ---------- Compilación ----------

async function buildAll(version, stage) {
  step('Compilando UmbraStream ' + version);
  await exec('npm', ['run', 'db:generate']);
  await exec('npm', ['run', 'build']);
  if (!flag('--skip-tests')) {
    step('Pruebas');
    await exec(process.execPath, ['--test', 'scripts/update.test.mjs', 'scripts/libmpv.test.mjs']);
    await exec('npm', ['test']);
  }

  step('Descargando Node.js ' + nodeVersion + ', motores de Prisma y SDK de .NET');
  await prepareDownloads(join(stage, 'download'));

  // libmpv para el reproductor nativo de UmbraStream Player: arm64 en Mac y x64 en Windows, compilaciones LGPL con suma SHA-256 fijada.
  step('Descargando y verificando libmpv');
  const mpv = await prepareLibmpv(join(stage, 'libmpv'));
  console.log('  ✓ ' + Object.keys(mpv.mac.sums).length + ' bibliotecas para Mac (arm64) y libmpv-2.dll para Windows (x64), compilaciones LGPL');

  step('Instalando las dependencias del servidor para cada plataforma');
  await exec(process.execPath, ['scripts/portable-deps.mjs', stage]);
  for (const [folder, os, cpu] of [['deps-mac-arm64', 'darwin', 'arm64'], ['deps-win-x64', 'win32', 'x64']]) {
    await exec('npm', ['install', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', '--os=' + os, '--cpu=' + cpu,
      '--cache', join(root, '.npm-cache'), '--prefix', join(stage, folder)]);
  }

  step('Montando los entornos de ejecución');
  await exec(process.execPath, ['scripts/assemble-portable.mjs', stage]);

  step('Compilando NovaStream.exe');
  await exec(process.execPath, ['scripts/windows-icon.mjs']);
  const published = join(stage, 'dotnet-publish');
  await exec(join(stage, 'download', 'dotnet', 'dotnet'), ['publish', 'apps/windows/NovaStream.csproj', '-c', 'Release', '-r', 'win-x64', '--self-contained', 'true',
    '-p:DebugType=none', '-o', published, '--nologo'], { env: { DOTNET_CLI_TELEMETRY_OPTOUT: '1', DOTNET_NOLOGO: '1', DOTNET_ROOT: join(stage, 'download', 'dotnet') } });
  await copyFile(join(published, 'NovaStream.exe'), join(stage, 'windows', 'NovaStream.exe'));

  step('Compilando UmbraStream Player para Windows');
  await dotnet(stage, ['publish', 'apps/windows-player/NovaStreamPlayer.csproj', '-c', 'Release', '-r', 'win-x64', '--self-contained', 'true',
    '-p:DebugType=none', '-p:MpvDll=' + join(mpv.windows.folder, 'libmpv-2.dll'), '-o', join(stage, 'dotnet-player'), '--nologo']);
  await mkdir(join(stage, 'winplayer'), { recursive: true });
  await copyFile(join(stage, 'dotnet-player', 'NovaStream Player.exe'), join(stage, 'winplayer', 'NovaStream Player.exe'));

  step('Compilando las apps de macOS');
  await mkdir(join(stage, 'mac'), { recursive: true });
  await exec('sh', ['scripts/build-macos.sh'], { env: { NOVA_MAC_RUNTIME_DIR: join(stage, 'mac-runtime'), NOVA_MAC_APP_OUTPUT: join(stage, 'mac', 'UmbraStream.app') } });

  step('Compilando UmbraStream Player');
  await exec('sh', ['scripts/build-player.sh'], { env: { NOVA_PLAYER_OUTPUT: join(stage, 'player', 'UmbraStream Player.app'), NOVA_LIBMPV_DIR: mpv.mac.folder } });
  return mpv;
}

function dotnet(stage, list) {
  return exec(join(stage, 'download', 'dotnet', 'dotnet'), list,
    { env: { DOTNET_CLI_TELEMETRY_OPTOUT: '1', DOTNET_NOLOGO: '1', DOTNET_ROOT: join(stage, 'download', 'dotnet') } });
}

async function packageAll(version, stage, output) {
  step('Creando los ZIP');
  await rm(output, { recursive: true, force: true });
  await mkdir(output, { recursive: true });
  const zips = [];
  for (const edition of editions) {
    const folder = join(stage, 'package-' + edition.key);
    await rm(folder, { recursive: true, force: true });
    await mkdir(folder);
    if (edition.key === 'windows') {
      await cp(join(stage, 'windows', 'NovaStream.exe'), join(folder, 'NovaStream.exe'));
      await cp(join(stage, 'windows', 'runtime'), join(folder, 'runtime'), { recursive: true });
    } else if (edition.key === 'winplayer') {
      await cp(join(stage, 'winplayer', 'NovaStream Player.exe'), join(folder, 'NovaStream Player.exe'));
      await mkdir(join(folder, 'Licencias'));
      for (const name of licenseFiles) await copyFile(join(root, 'apps', 'player', 'licenses', name), join(folder, 'Licencias', name));
    } else {
      await exec('/usr/bin/ditto', [join(stage, edition.key, edition.app), join(folder, edition.app)]);
    }
    await copyFile(join(root, 'LICENSE'), join(folder, 'LICENSE'));
    const leeme = (await readFile(join(root, 'scripts', 'leeme', edition.leeme), 'utf8')).replaceAll('{{version}}', version);
    await writeFile(join(folder, 'LEEME.txt'), leeme);
    const zip = join(output, 'UmbraStream-' + version + '-' + edition.asset + '.zip');
    await exec('/usr/bin/ditto', ['-c', '-k', '--norsrc', '--noextattr', '--noqtn', '--noacl', folder, zip]);
    zips.push({ edition, zip, folder });
  }
  step('Creando los instaladores');
  const zipOf = key => zips.find(item => item.edition.key === key).zip;
  const pkg = join(output, 'UmbraStream-' + version + '-macOS.pkg');
  await exec('sh', ['scripts/build-pkg.sh', join(stage, 'mac', 'UmbraStream.app'), join(stage, 'player', 'UmbraStream Player.app'), version, pkg]);
  await dotnet(stage, ['publish', 'apps/windows-setup/NovaStreamSetup.csproj', '-c', 'Release', '-r', 'win-x64', '--self-contained', 'true',
    '-p:DebugType=none', '-p:ServerPayload=' + zipOf('windows'), '-p:PlayerPayload=' + zipOf('winplayer'), '-o', join(stage, 'dotnet-setup'), '--nologo']);
  const setup = join(output, 'UmbraStream-' + version + '-Windows-Setup.exe');
  await copyFile(join(stage, 'dotnet-setup', 'Instalar UmbraStream.exe'), setup);
  const installers = { pkg, setup };

  const sums = [];
  for (const file of [...zips.map(item => item.zip), pkg, setup]) sums.push(await sha256(file) + '  ' + file.split('/').at(-1));
  await writeFile(join(output, 'SHA256SUMS.txt'), sums.join('\n') + '\n');
  return { zips, installers };
}

// ---------- Verificación ----------

async function freePort() {
  return new Promise((ok, fail) => {
    const server = createServer().listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => ok(port)); });
    server.once('error', fail);
  });
}

async function smoke(runtime, label) {
  const state = await mkdtemp(join(cache, 'smoke-'));
  const port = await freePort();
  const child = spawn(join(runtime, 'bin', 'node-arm64'), [join(runtime, 'scripts', 'portable.mjs')], {
    cwd: runtime, stdio: ['ignore', 'ignore', 'pipe'],
    env: { PATH: process.env.PATH, HOME: process.env.HOME, NOVASTREAM_STATE: state, NOVASTREAM_TRAY_PORT: String(port) }
  });
  let errors = '';
  child.stderr.on('data', chunk => { errors += chunk; });
  try {
    for (let attempt = 0; attempt < 120; attempt++) {
      if (child.exitCode !== null) break;
      const health = await fetch('http://127.0.0.1:' + port + '/api/health').then(r => r.ok ? r.json() : null).catch(() => null);
      if (health?.service === 'novastream') {
        const page = await fetch('http://127.0.0.1:' + port + '/', { headers: { Accept: 'text/html' } }).then(r => r.text());
        if (!page.includes('id="root"')) throw new Error('La interfaz no se sirve en ' + label);
        console.log('  ✓ el servidor arranca (' + label + ')');
        const lan = Object.values(networkInterfaces()).flat().find(item => item?.family === 'IPv4' && !item.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(item.address));
        if (lan) {
          const remote = await fetch('http://' + lan.address + ':' + port + '/api/health').then(r => r.status).catch(() => 0);
          if (remote !== 200) throw new Error('El servidor no responde desde la red local (' + lan.address + '): ' + remote);
          console.log('  ✓ responde desde la red local (' + lan.address + ')');
        } else console.log('  · Sin red local: se omite la prueba de acceso por red');
        return;
      }
      await sleep(500);
    }
    throw new Error('El servidor no arrancó (' + label + '):\n' + errors.slice(-2000));
  } finally {
    child.kill('SIGTERM');
    await sleep(500);
    await rm(state, { recursive: true, force: true });
  }
}

/** Comprueba que el Player lleva libmpv sin cambios (SHA-256), con su arquitectura y sus licencias. */
async function verifyLibmpv(edition, out, mpv) {
  if (edition.key === 'player') {
    const app = join(out, edition.app, 'Contents');
    const frameworks = join(app, 'Frameworks');
    const bundled = (await readdir(frameworks)).filter(name => name.endsWith('.dylib')).sort();
    if (bundled.join() !== Object.keys(mpv.mac.sums).sort().join()) throw new Error(edition.asset + ': las bibliotecas de libmpv no coinciden con las verificadas.');
    for (const name of bundled) {
      if (await fileSha256(join(frameworks, name)) !== mpv.mac.sums[name]) throw new Error(edition.asset + ': ' + name + ' no coincide con su suma SHA-256.');
    }
    await checkMacLibmpv(frameworks);
    for (const name of licenseFiles) await access(join(app, 'Resources', 'Licencias', name));
    const linked = await exec('/usr/bin/otool', ['-l', join(app, 'MacOS', 'NovaStreamPlayer')], { capture: true });
    if (!linked.includes('@executable_path/../Frameworks')) throw new Error(edition.asset + ': el ejecutable no busca libmpv en Contents/Frameworks.');
    console.log('  ✓ libmpv arm64 · ' + bundled.length + ' bibliotecas con SHA-256 verificada · LGPL con sus licencias');
  } else {
    const dll = await bundledFile(join(out, 'NovaStream Player.exe'), 'libmpv-2.dll');
    if (!dll) throw new Error(edition.asset + ': NovaStream Player.exe no incluye libmpv-2.dll.');
    const hash = createHash('sha256').update(dll).digest('hex');
    if (hash !== mpv.windows.sums['libmpv-2.dll']) throw new Error(edition.asset + ': libmpv-2.dll no coincide con su suma SHA-256.');
    const copy = join(out, 'libmpv-2.dll');
    await writeFile(copy, dll);
    if (!await checkLicense(copy)) throw new Error(edition.asset + ': libmpv-2.dll no es una compilación LGPL.');
    await rm(copy);
    for (const name of licenseFiles) await access(join(out, 'Licencias', name));
    console.log('  ✓ libmpv-2.dll x64 incluida con SHA-256 verificada · LGPL con sus licencias');
  }
}

async function verify(version, zips, mpv) {
  step('Verificando los ZIP');
  for (const { edition, zip } of zips) {
    const out = await mkdtemp(join(cache, 'verify-'));
    try {
      await exec('/usr/bin/ditto', ['-x', '-k', zip, out]);
      const listing = (await exec('/usr/bin/zipinfo', ['-1', zip], { capture: true })).split('\n').filter(Boolean);
      if (listing.some(path => path.endsWith('.map'))) throw new Error(zip + ' contiene archivos .map');
      if (listing.some(path => path.startsWith('__MACOSX') || path.split('/').some(part => part.startsWith('._')))) throw new Error(zip + ' contiene metadatos de macOS');
      let runtime;
      if (edition.key === 'winplayer') {
        const allowed = ['NovaStream Player.exe', 'LICENSE', 'LEEME.txt', 'Licencias/', ...licenseFiles.map(name => 'Licencias/' + name)];
        for (const path of listing) if (!allowed.includes(path)) throw new Error('Ruta inesperada en el ZIP del Player de Windows: ' + path);
        if ((await stat(join(out, 'NovaStream Player.exe'))).size < 30 * 1048576) throw new Error('NovaStream Player.exe está incompleto.');
        await verifyLibmpv(edition, out, mpv);
        console.log('  ✓ ' + zip.split('/').at(-1));
        continue;
      }
      if (edition.key === 'windows') {
        const roots = new Set(['NovaStream.exe', 'runtime', 'LICENSE', 'LEEME.txt']);
        for (const path of listing) if (!roots.has(path.split('/')[0])) throw new Error('Ruta inesperada en el ZIP de Windows: ' + path);
        await access(join(out, 'NovaStream.exe'));
        await access(join(out, 'runtime', 'bin', 'node.exe'));
        await access(join(out, 'runtime', 'node_modules', '.prisma', 'client', 'query_engine-windows.dll.node'));
        await access(join(out, 'runtime', 'node_modules', '@img', 'sharp-win32-x64'));
        runtime = join(out, 'runtime');
      } else {
        const app = join(out, edition.app);
        await exec('/usr/bin/codesign', ['--verify', '--deep', '--strict', app]);
        for (const [key, value] of [['CFBundleIdentifier', edition.bundleId], ['CFBundleShortVersionString', version]]) {
          const actual = (await exec('/usr/libexec/PlistBuddy', ['-c', 'Print :' + key, join(app, 'Contents', 'Info.plist')], { capture: true })).trim();
          if (actual !== value) throw new Error(edition.asset + ': ' + key + ' es ' + actual + ', se esperaba ' + value);
        }
        if (edition.key === 'player') {
          const slices = (await exec('/usr/bin/lipo', ['-archs', join(app, 'Contents', 'MacOS', 'NovaStreamPlayer')], { capture: true })).trim().split(/\s+/);
          if (slices.join(' ') !== 'arm64') throw new Error(edition.asset + ': debe compilarse solo para Apple Silicon (tiene ' + slices.join(', ') + ')');
          await access(join(app, 'Contents', 'Resources', 'connect.html'));
          const schemes = await exec('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleURLTypes:0:CFBundleURLSchemes:0', join(app, 'Contents', 'Info.plist')], { capture: true });
          if (schemes.trim() !== 'novastream-player') throw new Error(edition.asset + ': falta el enlace novastream-player://');
          await verifyLibmpv(edition, out, mpv);
          console.log('  ✓ ' + zip.split('/').at(-1));
          continue;
        }
        runtime = join(app, 'Contents', 'Resources', 'runtime');
        if (await exists(join(runtime, 'bin', 'node-x64'))) throw new Error(edition.asset + ' aún incluye Node.js para Intel');
        for (const binary of ['NovaStream', 'NovaProcess']) {
          const slices = (await exec('/usr/bin/lipo', ['-archs', join(app, 'Contents', 'MacOS', binary)], { capture: true })).trim();
          if (slices !== 'arm64') throw new Error(edition.asset + ': ' + binary + ' debe ser solo para Apple Silicon (tiene ' + slices + ')');
        }
        await smoke(runtime, 'Apple Silicon');
      }
      const inner = JSON.parse(await readFile(join(runtime, 'package.json'), 'utf8')).version;
      if (inner !== version) throw new Error(edition.asset + ': el runtime indica la versión ' + inner);
      const updater = await readFile(join(runtime, 'scripts', 'update.mjs'), 'utf8');
      if (!updater.includes("'" + downloadsRepo + "'")) throw new Error(edition.asset + ': el actualizador no consulta ' + downloadsRepo);
      console.log('  ✓ ' + zip.split('/').at(-1));
    } finally {
      await rm(out, { recursive: true, force: true });
    }
  }
}

async function verifyInstallers(version, { pkg, setup }, zips) {
  step('Verificando los instaladores');
  const out = await mkdtemp(join(cache, 'pkg-'));
  try {
    const expanded = join(out, 'expandido');
    await exec('/usr/sbin/pkgutil', ['--expand', pkg, expanded]);
    const distribution = await readFile(join(expanded, 'Distribution'), 'utf8');
    if (!distribution.includes('hostArchitectures="arm64"')) throw new Error('El instalador de macOS debe limitarse a Apple Silicon.');
    const info = await readFile(join(expanded, 'UmbraStream.pkg', 'PackageInfo'), 'utf8');
    for (const [name, id] of [['UmbraStream Server.app', 'local.novastream.portable'], ['UmbraStream Player.app', 'local.novastream.player']]) {
      const bundle = info.match(new RegExp('<bundle path="\\./Applications/' + name.replace('.', '\\.') + '" id="([^"]+)" CFBundleShortVersionString="([^"]+)"'));
      if (!bundle || bundle[1] !== id || bundle[2] !== version) throw new Error('El instalador de macOS no contiene ' + name + ' ' + version);
    }
    if (!/relocatable="false"/.test(info)) throw new Error('El instalador de macOS podría instalar las apps fuera de Aplicaciones.');
    for (const script of ['preinstall', 'postinstall']) await access(join(expanded, 'UmbraStream.pkg', 'Scripts', script));
    console.log('  ✓ ' + pkg.split('/').at(-1) + ' · UmbraStream Server y UmbraStream Player · ' + Math.round((await stat(pkg)).size / 1048576) + ' MB');
  } finally { await rm(out, { recursive: true, force: true }); }
  const payload = (await stat(zips.find(item => item.edition.key === 'windows').zip)).size + (await stat(zips.find(item => item.edition.key === 'winplayer').zip)).size;
  const size = (await stat(setup)).size;
  if (size < payload) throw new Error('El instalador de Windows no contiene las dos apps.');
  console.log('  ✓ ' + setup.split('/').at(-1) + ' · UmbraStream Server y UmbraStream Player · ' + Math.round(size / 1048576) + ' MB');
}

// ---------- NovaInstaller ----------

// NovaInstaller guarda lo que se publica: un instalador por sistema y, en Releases, todos los archivos de cada versión.
async function updateInstaller(version, { pkg, setup }) {
  step('Actualizando ' + installer);
  for (const [folder, file, name, leeme] of [['MacOS', pkg, 'Instalar UmbraStream.pkg', 'instalar-macos.txt'], ['Windows', setup, 'Instalar UmbraStream.exe', 'instalar-windows.txt']]) {
    const target = join(installer, folder);
    const fresh = target + '.nuevo';
    await rm(fresh, { recursive: true, force: true });
    await mkdir(fresh, { recursive: true });
    await copyFile(file, join(fresh, name));
    await writeFile(join(fresh, 'LEEME.txt'), (await readFile(join(root, 'scripts', 'leeme', leeme), 'utf8')).replaceAll('{{version}}', version));
    await rm(target, { recursive: true, force: true });
    await rename(fresh, target);
  }
  await rm(join(installer, 'Player'), { recursive: true, force: true });
}

// ---------- Publicación ----------

async function publish(version, notes, output, zips, installers) {
  const tag = 'v' + version;
  step('Comprobando git');
  const status = await exec('git', ['status', '--porcelain', '--untracked-files=no'], { capture: true });
  if (status.trim()) throw new Error('Hay cambios sin confirmar. Haz commit antes de publicar:\n' + status);
  const existing = await exec('gh', ['release', 'list', '-R', downloadsRepo, '--json', 'tagName', '--jq', '.[].tagName'], { capture: true });
  if (existing.split('\n').includes(tag)) throw new Error('La release ' + tag + ' ya existe en ' + downloadsRepo + '.');

  step('Subiendo el código a ' + downloadsRepo);
  const tags = await exec('git', ['tag', '--list', tag], { capture: true });
  if (!tags.trim()) await exec('git', ['tag', '-a', tag, '-m', 'UmbraStream ' + version]);
  await exec('git', ['push', 'origin', 'HEAD:main']);
  await exec('git', ['push', 'origin', tag]);

  step('Creando la release ' + tag + ' en ' + downloadsRepo);
  // La descripción de la release se publica en inglés con las notas de RELEASES.md.
  const body = '## Download\n\n' +
    '- **UmbraStream-' + version + '-macOS.pkg** · Installer for Macs with Apple Silicon. Installs UmbraStream Server and UmbraStream Player in Applications.\n' +
    '- **UmbraStream-' + version + '-Windows-Setup.exe** · Installer for Windows 11 (Intel or AMD). Installs UmbraStream Server and UmbraStream Player.\n\n' +
    "## What's new\n\n" + notes + '\n\n## Other files\n\n' +
    "The ZIP files are used by the apps' automatic updates; you don't need to download them. `SHA256SUMS.txt` contains the checksums of every file.\n";
  const notesFile = join(output, 'notas.md');
  await writeFile(notesFile, body);
  await exec('gh', ['release', 'create', tag, '-R', downloadsRepo, '--title', 'UmbraStream ' + version, '--notes-file', notesFile,
    ...(flag('--prerelease') ? ['--prerelease'] : []), installers.pkg, installers.setup, ...zips.map(item => item.zip), join(output, 'SHA256SUMS.txt')]);

  step('Comprobando que el actualizador encuentra la versión');
  const releases = JSON.parse(await exec('gh', ['api', 'repos/' + downloadsRepo + '/releases?per_page=100'], { capture: true }));
  for (const type of ['mac', 'windows']) {
    const result = selectUpdate(releases, '0.0.1', type);
    if (result.state !== 'available' || result.version !== version) throw new Error('El actualizador no ve ' + version + ' para ' + type + ': ' + result.state);
  }
  const published = releases.find(item => item.tag_name === tag)?.assets ?? [];
  for (const name of ['Player-macOS.zip', 'Player-Windows-x64.zip', 'macOS.pkg', 'Windows-Setup.exe']) {
    if (!published.some(asset => asset.name === 'UmbraStream-' + version + '-' + name && /^sha256:[a-f0-9]{64}$/.test(asset.digest ?? ''))) {
      throw new Error('La release no tiene ' + name + ' con su suma SHA-256.');
    }
  }
  console.log('  ✓ los actualizadores de Server y Player (macOS y Windows) encuentran la ' + version + ' y los instaladores están publicados');
  console.log('\nPublicado: https://github.com/' + downloadsRepo + '/releases/tag/' + tag);
}

// ---------- Principal ----------

try {
  if (process.platform !== 'darwin') throw new Error('Las releases se preparan en macOS.');
  if (args[0] === 'bump') {
    await bump(args[1]);
  } else {
    const version = await currentVersion();
    const notes = await checkVersion(version);
    const stage = join(cache, version);
    const checking = flag('--check');
    if (checking && flag('--publish')) throw new Error('--check y --publish no se pueden combinar.');
    const output = checking ? join(cache, 'check-v' + version) : join(installer, 'Releases', 'v' + version);
    await rm(stage, { recursive: true, force: true });
    await mkdir(stage, { recursive: true });
    const mpv = await buildAll(version, stage);
    const { zips, installers } = await packageAll(version, stage, output);
    await verify(version, zips, mpv);
    await verifyInstallers(version, installers, zips);
    if (checking) {
      for (const { zip } of zips) console.log('  ' + zip.split('/').at(-1) + ' · ' + Math.round((await stat(zip)).size / 1048576) + ' MB');
      console.log('\nComprobación terminada. No se ha modificado NovaInstaller.');
    } else {
      await updateInstaller(version, installers);
      if (flag('--publish')) await publish(version, notes, output, zips, installers);
      else console.log('\nListo. Los instaladores y paquetes están en ' + output + '\nPara publicarlos: npm run release -- --publish');
    }
    if (checking) console.log('Instaladores de prueba: ' + installers.pkg + ' y ' + installers.setup);
    for (const entry of await readdir(cache)) if (entry !== 'downloads' && !(checking && entry === 'check-v' + version)) await rm(join(cache, entry), { recursive: true, force: true });
  }
} catch (error) {
  console.error('\n✗ ' + (error instanceof Error ? error.message : String(error)));
  process.exitCode = 1;
}
