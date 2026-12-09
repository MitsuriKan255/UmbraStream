// Publica una versión puente en un repositorio de descargas antiguo, para que las apps instaladas lleguen a la nueva ubicación.
//
//   node scripts/bridge-release.mjs <versión> downloads    Copia la release a UmbraStream-Downloads (apps 0.6.0 y 0.6.1).
//   node scripts/bridge-release.mjs <versión> novastream   La vuelve a empaquetar para NovaStream-Downloads (apps 0.5.4 y anteriores).
//
// Desde la 0.6.2 las releases se publican en MitsuriKan255/UmbraStream, el repositorio del proyecto.
// · Las apps 0.6.0 y 0.6.1 buscan «UmbraStream-<versión>-<edición>.zip» en UmbraStream-Downloads.
// · Las apps 0.5.4 y anteriores buscan «NovaStream-<versión>-<edición>.zip» en NovaStream-Downloads, con «NovaStream.app»
//   y «NovaStream Player.app» dentro. Al actualizarse, las apps de Mac se renombran a UmbraStream al abrirse.
// El script toma los ZIP ya publicados de ../NovaInstaller/Releases/v<versión>.
import { mkdtemp, rename, rm, stat, copyFile, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const projectRepo = 'MitsuriKan255/UmbraStream';
const targets = {
  downloads: { repo: 'MitsuriKan255/UmbraStream-Downloads', prefix: 'UmbraStream-', repackage: false },
  novastream: { repo: 'MitsuriKan255/NovaStream-Downloads', prefix: 'NovaStream-', repackage: true }
};
const [version, targetName] = process.argv.slice(2);
const target = targets[targetName];
if (!/^\d+\.\d+\.\d+$/.test(version ?? '') || !target) throw new Error('Uso: node scripts/bridge-release.mjs <versión> downloads|novastream');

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
    const output = join(work, target.prefix + version + '-' + edition + '.zip');
    if (target.repackage && from) {
      const folder = join(work, edition);
      await exec('/usr/bin/ditto', ['-x', '-k', zip, folder]);
      await rename(join(folder, from), join(folder, to));
      await exec('/usr/bin/codesign', ['--verify', '--deep', '--strict', join(folder, to)]);
      await exec('/usr/bin/ditto', ['-c', '-k', '--norsrc', '--noextattr', '--noqtn', '--noacl', folder, output]);
    } else {
      await copyFile(zip, output);
    }
    assets.push(output);
    console.log('  ✓ ' + output.split('/').at(-1));
  }

  const tag = 'v' + version;
  const archived = (await exec('gh', ['repo', 'view', target.repo, '--json', 'isArchived', '--jq', '.isArchived'], true)).trim() === 'true';
  if (archived) await exec('gh', ['repo', 'unarchive', target.repo, '--yes']);
  const notes = join(work, 'notas.md');
  await writeFile(notes, '**UmbraStream is now open source and its releases moved to https://github.com/' + projectRepo + '.**\n\n' +
    'This release only exists so that installed apps update themselves and start using the new location. ' +
    'Download installers from https://github.com/' + projectRepo + '/releases.\n');
  await exec('gh', ['release', 'create', tag, '-R', target.repo, '--title', 'UmbraStream ' + version + ' (update bridge)', '--notes-file', notes, ...assets]);

  // Comprobación con la misma regla que usan las apps antiguas: URL exacta y suma SHA-256 publicada.
  const releases = JSON.parse(await exec('gh', ['api', 'repos/' + target.repo + '/releases?per_page=100'], true));
  const release = releases.find(item => item.tag_name === tag);
  for (const asset of assets.map(path => path.split('/').at(-1))) {
    const found = release?.assets.find(item => item.name === asset);
    const url = 'https://github.com/' + target.repo + '/releases/download/' + tag + '/' + asset;
    if (!found || found.browser_download_url !== url || !/^sha256:[a-f0-9]{64}$/.test(found.digest ?? '')) throw new Error('Falta ' + asset + ' en la release puente.');
  }
  if (archived) await exec('gh', ['repo', 'archive', target.repo, '--yes']);
  console.log('\nPuente publicado: https://github.com/' + target.repo + '/releases/tag/' + tag);
} finally {
  await rm(work, { recursive: true, force: true });
}
