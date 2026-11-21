// Publica la versión puente para las instalaciones que todavía se llaman NovaStream.
//
//   node scripts/bridge-release.mjs <versión>
//
// Las apps 0.5.4 y anteriores buscan actualizaciones en MitsuriKan255/NovaStream-Downloads, con paquetes
// «NovaStream-<versión>-<edición>.zip» que contienen «NovaStream.app» y «NovaStream Player.app».
// Este script toma los ZIP ya publicados de UmbraStream en ../NovaInstaller/Releases/v<versión>, los vuelve a
// empaquetar con esos nombres y los publica en NovaStream-Downloads. Las apps actualizadas pasan a consultar
// UmbraStream-Downloads y, en Mac, se renombran a UmbraStream al abrirse.
import { mkdtemp, rename, rm, stat, copyFile, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const bridgeRepo = 'MitsuriKan255/NovaStream-Downloads';
const newRepo = 'MitsuriKan255/UmbraStream-Downloads';
const version = process.argv[2];
if (!/^\d+\.\d+\.\d+$/.test(version ?? '')) throw new Error('Uso: node scripts/bridge-release.mjs <versión>');

function exec(command, args, capture = false) {
  return new Promise((ok, fail) => {
    const child = spawn(command, args, { stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit' });
    let output = '';
    child.stdout?.on('data', chunk => { output += chunk; });
    child.on('error', fail);
    child.on('exit', code => code === 0 ? ok(output) : fail(new Error(command + ' terminó con el código ' + code)));
  });
}

const source = resolve(root, '..', 'NovaInstaller', 'Releases', 'v' + version);
const work = await mkdtemp(join(tmpdir(), 'umbrastream-bridge-'));
try {
  const editions = [
    ['macOS-universal', 'UmbraStream.app', 'NovaStream.app'],
    ['Player-macOS', 'UmbraStream Player.app', 'NovaStream Player.app'],
    ['Windows-x64'],
    ['Player-Windows-x64']
  ];
  const assets = [];
  for (const [edition, from, to] of editions) {
    const zip = join(source, 'UmbraStream-' + version + '-' + edition + '.zip');
    await stat(zip);
    const target = join(work, 'NovaStream-' + version + '-' + edition + '.zip');
    if (from) {
      const folder = join(work, edition);
      await exec('/usr/bin/ditto', ['-x', '-k', zip, folder]);
      await rename(join(folder, from), join(folder, to));
      await exec('/usr/bin/codesign', ['--verify', '--deep', '--strict', join(folder, to)]);
      await exec('/usr/bin/ditto', ['-c', '-k', '--norsrc', '--noextattr', '--noqtn', '--noacl', folder, target]);
    } else {
      await copyFile(zip, target);
    }
    assets.push(target);
    console.log('  ✓ ' + target.split('/').at(-1));
  }

  const tag = 'v' + version;
  // Tras renombrar el repo, GitHub redirige el nombre antiguo al nuevo: solo cuenta si el repo se llama así de verdad.
  const exists = await exec('gh', ['repo', 'view', bridgeRepo, '--json', 'name', '--jq', '.name'], true)
    .then(name => name.trim() === bridgeRepo.split('/')[1], () => false);
  if (!exists) {
    await exec('gh', ['repo', 'create', bridgeRepo, '--public', '--add-readme', '--description',
      'NovaStream is now UmbraStream. Downloads: https://github.com/' + newRepo]);
  }
  const notes = join(work, 'notas.md');
  await writeFile(notes, '**NovaStream is now UmbraStream.**\n\nThis release only exists so that apps installed as NovaStream update themselves. ' +
    'From now on, downloads and updates are published in https://github.com/' + newRepo + '.\n');
  await exec('gh', ['release', 'create', tag, '-R', bridgeRepo, '--title', 'UmbraStream ' + version + ' (NovaStream update)', '--notes-file', notes, ...assets]);

  // Comprobación con la misma regla que usan las apps 0.5.4: URL exacta y suma SHA-256 publicada.
  const releases = JSON.parse(await exec('gh', ['api', 'repos/' + bridgeRepo + '/releases?per_page=100'], true));
  const release = releases.find(item => item.tag_name === tag);
  for (const asset of assets.map(path => path.split('/').at(-1))) {
    const found = release?.assets.find(item => item.name === asset);
    const url = 'https://github.com/' + bridgeRepo + '/releases/download/' + tag + '/' + asset;
    if (!found || found.browser_download_url !== url || !/^sha256:[a-f0-9]{64}$/.test(found.digest ?? '')) throw new Error('Falta ' + asset + ' en la release puente.');
  }
  console.log('\nPuente publicado: https://github.com/' + bridgeRepo + '/releases/tag/' + tag);
} finally {
  await rm(work, { recursive: true, force: true });
}
