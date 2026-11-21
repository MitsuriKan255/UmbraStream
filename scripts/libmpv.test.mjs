import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { deflateRawSync } from 'node:zlib';
import { bundledFile, checkLicense, libmpv } from './libmpv.mjs';

const signature = Buffer.from('8b1202b96a612038727b930214d7a03213f5b9e6efae3318ee3b2dce24b36aae', 'hex');

function name(text) { return Buffer.concat([Buffer.from([Buffer.byteLength(text)]), Buffer.from(text)]); }
function int64(value) { const buffer = Buffer.alloc(8); buffer.writeBigInt64LE(BigInt(value)); return buffer; }

// Ejecutable de .NET de un solo archivo mínimo: contenido, índice (formato 6) y firma.
function bundle(files) {
  const parts = [Buffer.from('MZ-prueba')];
  let offset = parts[0].length;
  const entries = [];
  for (const [file, data, compress] of files) {
    const stored = compress ? deflateRawSync(data) : data;
    entries.push(Buffer.concat([int64(offset), int64(data.length), int64(compress ? stored.length : 0), Buffer.from([0]), name(file)]));
    parts.push(stored);
    offset += stored.length;
  }
  const header = Buffer.alloc(12);
  header.writeUInt32LE(6, 0);
  header.writeUInt32LE(0, 4);
  header.writeInt32LE(files.length, 8);
  const index = Buffer.concat([header, name('id'), Buffer.alloc(40), ...entries]);
  return Buffer.concat([...parts, index, int64(offset), signature]);
}

test('extrae libmpv-2.dll comprimida de un ejecutable de un solo archivo', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'nova-libmpv-'));
  try {
    const dll = Buffer.from('MZ libmpv -Dgpl=false '.repeat(200));
    const exe = join(folder, 'player.exe');
    await writeFile(exe, bundle([['Player.dll', Buffer.from('gestionado'), false], ['libmpv-2.dll', dll, true]]));
    assert.deepEqual(await bundledFile(exe, 'libmpv-2.dll'), dll);
    assert.equal(await bundledFile(exe, 'otra.dll'), null);
  } finally { await rm(folder, { recursive: true, force: true }); }
});

test('acepta solo compilaciones LGPL de libmpv', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'nova-libmpv-'));
  try {
    const path = join(folder, 'lib');
    await writeFile(path, 'mpv -Dgpl=false -Dlibmpv=true');
    assert.equal(await checkLicense(path), true);
    for (const text of ['-Dgpl=true', 'ffmpeg --enable-gpl', '--enable-nonfree', 'libx264 encoder']) {
      await writeFile(path, 'mpv -Dgpl=false ' + text);
      await assert.rejects(checkLicense(path), /LGPL/);
    }
  } finally { await rm(folder, { recursive: true, force: true }); }
});

test('las descargas de libmpv están fijadas por versión y suma SHA-256', () => {
  for (const { url, sha256 } of Object.values(libmpv)) {
    assert.match(url, /^https:\/\/github\.com\/[^/]+\/[^/]+\/releases\/download\/[^/]+\/[^/]+$/);
    assert.match(sha256, /^[a-f0-9]{64}$/);
  }
  assert.match(libmpv.mac.url, /macos-arm64/);
  assert.match(libmpv.windows.url, /lgpl-x86_64/);
});
