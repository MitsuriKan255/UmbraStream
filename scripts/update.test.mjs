import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { selectUpdate, swapInstallation } from './update.mjs';

const url = 'https://github.com/MitsuriKan255/NovaStream-Downloads/releases/download/';
function release(version, type = 'macOS-universal') {
  const name = 'NovaStream-' + version + '-' + type + '.zip';
  return { tag_name: 'v' + version, body: 'Novedades', draft: false, prerelease: true, assets: [{
    name, state: 'uploaded', browser_download_url: url + 'v' + version + '/' + name, digest: 'sha256:' + 'a'.repeat(64), size: 30
  }] };
}

test('compara versiones numéricas e incluye publicaciones preliminares', () => {
  assert.equal(selectUpdate([release('0.3.9'), release('0.3.10')], '0.3.6', 'mac').version, '0.3.10');
  assert.deepEqual(selectUpdate([release('0.3.9')], '0.3.9', 'mac'), { state: 'current' });
  assert.deepEqual(selectUpdate([release('0.3.9')], '0.3.10', 'mac'), { state: 'current' });
});

test('requiere el paquete de la edición, publicado y verificable', () => {
  const draft = { ...release('0.3.9', 'macOS-universal'), draft: true };
  const invalid = release('0.3.8', 'macOS-universal');
  invalid.assets[0].browser_download_url = 'https://example.org/copia.zip';
  const privateRepo = release('0.3.10', 'macOS-universal');
  privateRepo.assets[0].browser_download_url = privateRepo.assets[0].browser_download_url.replace('NovaStream-Downloads/', 'NovaStream/');
  const valid = release('0.3.7', 'macOS-universal');
  assert.equal(selectUpdate([draft, invalid, privateRepo, valid], '0.3.6', 'mac').version, '0.3.7');
  assert.deepEqual(selectUpdate([release('0.3.9', 'Windows-x64')], '0.3.6', 'mac'), { state: 'missing' });
});

test('recupera app y runtime si la actualización falla al arrancar o al reemplazar los archivos', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nova-update-test-'));
  try {
    const app = join(workspace, 'installed');
    const backup = join(workspace, 'backup');
    const staged = join(workspace, 'staged');
    await Promise.all([app, backup, staged].map(folder => mkdir(folder)));
    const entries = ['NovaStream.exe', 'runtime'].map(name => ({ target: join(app, name), replacement: join(staged, name) }));
    const settings = join(app, 'carpeta-personal.txt');
    await writeFile(settings, 'datos');
    for (const { target, replacement } of entries) {
      await writeFile(target, 'anterior');
      await writeFile(replacement, 'nueva');
    }
    assert.equal(await swapInstallation(entries, backup, async () => false), false);
    for (const { target } of entries) assert.equal(await readFile(target, 'utf8'), 'anterior');
    await rm(entries[1].replacement);
    assert.equal(await swapInstallation(entries, backup, async () => assert.fail('inicio prematuro')), false);
    for (const { target } of entries) assert.equal(await readFile(target, 'utf8'), 'anterior');
    await writeFile(entries[1].replacement, 'nueva');
    assert.equal(await swapInstallation(entries, backup, async () => true), true);
    for (const { target } of entries) assert.equal(await readFile(target, 'utf8'), 'nueva');
    assert.equal(await readFile(settings, 'utf8'), 'datos');
  } finally { await rm(workspace, { recursive: true, force: true }); }
});

test('reintenta si un archivo sigue bloqueado unos instantes, como pasa en Windows con el antivirus', async () => {
  const { chmod } = await import('node:fs/promises');
  const workspace = await mkdtemp(join(tmpdir(), 'nova-update-retry-'));
  const install = join(workspace, 'install');
  try {
    await mkdir(install);
    await mkdir(join(workspace, 'staged'));
    await mkdir(join(workspace, 'backup'));
    const target = join(install, 'NovaStream.exe');
    await writeFile(target, 'anterior');
    await writeFile(join(workspace, 'staged', 'NovaStream.exe'), 'nueva');
    await chmod(install, 0o555);
    setTimeout(() => { void chmod(install, 0o755); }, 500);
    const installed = await swapInstallation([{ target, replacement: join(workspace, 'staged', 'NovaStream.exe') }],
      join(workspace, 'backup'), async () => true, 40);
    assert.equal(installed, true);
    assert.equal(await readFile(target, 'utf8'), 'nueva');
  } finally {
    await chmod(install, 0o755).catch(() => {});
    await rm(workspace, { recursive: true, force: true });
  }
});
