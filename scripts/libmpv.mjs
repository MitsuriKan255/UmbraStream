#!/usr/bin/env node
// Descarga, verifica y prepara libmpv para el reproductor nativo de UmbraStream Player.
//
//   node scripts/libmpv.mjs [carpeta]   Prepara <carpeta>/mac (arm64) y <carpeta>/windows (x64). Por defecto .cache/libmpv.
//
// Solo se aceptan compilaciones LGPL: UmbraStream tiene licencia propia y no puede incluir componentes GPL.
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { access, copyFile, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { basename, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';

const root = fileURLToPath(new URL('../', import.meta.url));

// Para actualizar: cambia la dirección y la suma SHA-256 publicada por GitHub para ese archivo.
export const libmpv = {
  mac: {
    url: 'https://github.com/media-kit/libmpv-darwin-build/releases/download/v0.7.3/libmpv-libs_v0.7.3_macos-arm64-video-full.tar.gz',
    sha256: '9bb168ec908b4801f4231f411e3278a0aea644a2b03ce375c880d2813ab7f949'
  },
  windows: {
    url: 'https://github.com/zhongfly/mpv-winbuild/releases/download/2026-11-20-ee54be6e1d/mpv-dev-lgpl-x86_64-20261120-git-ee54be6e1d.7z',
    sha256: 'aa07b7e9213bfebc3e4118071d95efcf95fa0547690e6999421a724674f4c7ad'
  }
};

export const licenseFiles = ['TERCEROS.txt', 'LGPL-2.1.txt', 'LGPL-3.0.txt', 'GPL-3.0.txt'];

// Restos de componentes GPL o no redistribuibles que no pueden aparecer en ninguna biblioteca incluida.
const forbidden = ['-Dgpl=true', '--enable-gpl', '--enable-nonfree', 'libx264', 'libx265', 'libxvid', 'libfdk', 'libpostproc', 'x264_encoder_open'];

function run(command, list, capture = false) {
  return new Promise((ok, fail) => {
    const child = spawn(command, list, { cwd: root, stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit' });
    let output = '';
    child.stdout?.on('data', chunk => { output += chunk; });
    child.once('error', fail);
    child.once('exit', code => code === 0 ? ok(output) : fail(new Error(command + ' ' + list.join(' ') + ' terminó con código ' + code)));
  });
}

export async function sha256(path) {
  const hash = createHash('sha256');
  await pipeline(createReadStream(path), hash);
  return hash.digest('hex');
}

async function download({ url, sha256: expected }, store) {
  const destination = join(store, basename(new URL(url).pathname));
  if (await access(destination).then(() => true, () => false) && await sha256(destination) === expected) return destination;
  await mkdir(store, { recursive: true });
  const partial = destination + '.part';
  const response = await fetch(url, { signal: AbortSignal.timeout(900000) });
  if (!response.ok || !response.body) throw new Error('HTTP ' + response.status + ' en ' + url);
  await pipeline(Readable.fromWeb(response.body), createWriteStream(partial));
  if (await sha256(partial) !== expected) { await rm(partial, { force: true }); throw new Error('Suma SHA-256 incorrecta en ' + url); }
  await rename(partial, destination);
  return destination;
}

/** Comprueba que el binario declara una compilación LGPL y no contiene restos de componentes GPL. */
export async function checkLicense(path) {
  const data = await readFile(path);
  for (const text of forbidden) if (data.includes(text)) throw new Error(basename(path) + ' contiene «' + text + '»: no es una compilación LGPL.');
  return data.includes('-Dgpl=false');
}

async function checkMac(folder) {
  const files = (await readdir(folder)).filter(name => name.endsWith('.dylib')).sort();
  if (!files.includes('libmpv.dylib')) throw new Error('El paquete de libmpv para Mac no contiene libmpv.dylib.');
  let declared = false;
  for (const name of files) {
    const path = join(folder, name);
    const archs = (await run('/usr/bin/lipo', ['-archs', path], true)).trim();
    if (archs !== 'arm64') throw new Error(name + ' debe ser solo para Apple Silicon (tiene ' + archs + ')');
    if (await checkLicense(path)) declared = true;
    const links = (await run('/usr/bin/otool', ['-L', path], true)).split('\n').slice(1).map(line => line.trim().split(' ')[0]).filter(Boolean);
    for (const link of links) {
      if (link.startsWith('@rpath/') ? !files.includes(link.slice(7)) : !/^\/(System\/Library|usr\/lib)\//.test(link)) {
        throw new Error(name + ' depende de ' + link + ', que no se incluye.');
      }
    }
    const rpaths = [...(await run('/usr/bin/otool', ['-l', path], true)).matchAll(/cmd LC_RPATH\n\s+cmdsize \d+\n\s+path (\S+)/g)].map(match => match[1]);
    if (rpaths.length) throw new Error(name + ' aún busca bibliotecas en ' + rpaths.join(', '));
  }
  if (!declared) throw new Error('libmpv.dylib no declara la compilación LGPL (-Dgpl=false).');
  const avcodec = await readFile(join(folder, 'libavcodec.dylib'));
  if (!/libavcodec license: LGPL version/.test(avcodec.toString('latin1'))) throw new Error('libavcodec.dylib no es una compilación LGPL de FFmpeg.');
  return files;
}

async function checkWindows(folder) {
  const path = join(folder, 'libmpv-2.dll');
  const data = await readFile(path);
  const pe = data.readUInt32LE(0x3c);
  if (data.toString('latin1', pe, pe + 4) !== 'PE\0\0' || data.readUInt16LE(pe + 4) !== 0x8664) throw new Error('libmpv-2.dll no es una biblioteca de Windows x64.');
  if (!await checkLicense(path)) throw new Error('libmpv-2.dll no declara la compilación LGPL (-Dgpl=false).');
  if (!data.includes('d3d11va')) throw new Error('libmpv-2.dll no admite la decodificación por hardware d3d11va.');
  return ['libmpv-2.dll'];
}

/** Lista de sumas SHA-256 de las bibliotecas preparadas, para comprobar después que se empaquetaron sin cambios. */
async function manifest(folder, files) {
  const lines = [];
  for (const name of files) lines.push(await sha256(join(folder, name)) + '  ' + name);
  await writeFile(join(folder, 'SHA256SUMS.txt'), lines.join('\n') + '\n');
  return Object.fromEntries(lines.map(line => line.split('  ').reverse()));
}

export async function prepareLibmpv(target, store = join(root, '.cache', 'release', 'downloads')) {
  await rm(target, { recursive: true, force: true });
  const mac = join(target, 'mac');
  const windows = join(target, 'windows');
  const unpacked = join(target, 'unpacked');
  await mkdir(join(unpacked, 'mac'), { recursive: true });
  await mkdir(join(unpacked, 'windows'), { recursive: true });
  await mkdir(mac, { recursive: true });
  await mkdir(windows, { recursive: true });

  await run('/usr/bin/tar', ['-xzf', await download(libmpv.mac, store), '-C', join(unpacked, 'mac')]);
  const [inner] = await readdir(join(unpacked, 'mac'));
  for (const name of await readdir(join(unpacked, 'mac', inner))) {
    if (!name.endsWith('.dylib')) continue;
    const path = join(mac, name);
    await copyFile(join(unpacked, 'mac', inner, name), path);
    // Las rutas de búsqueda de la máquina de compilación (/nix/store/…) se eliminan: todo se carga desde Contents/Frameworks.
    const rpaths = [...(await run('/usr/bin/otool', ['-l', path], true)).matchAll(/cmd LC_RPATH\n\s+cmdsize \d+\n\s+path (\S+)/g)].map(match => match[1]);
    for (const rpath of rpaths) await run('/usr/bin/install_name_tool', ['-delete_rpath', rpath, path]);
    await run('/usr/bin/codesign', ['--force', '--sign', '-', path]);
  }
  // El 7z se abre con el tar de macOS (libarchive); solo se usa la DLL.
  await run('/usr/bin/tar', ['-xf', await download(libmpv.windows, store), '-C', join(unpacked, 'windows'), 'libmpv-2.dll']);
  await copyFile(join(unpacked, 'windows', 'libmpv-2.dll'), join(windows, 'libmpv-2.dll'));
  await rm(unpacked, { recursive: true, force: true });

  const result = { mac: { folder: mac, sums: await manifest(mac, await checkMac(mac)) }, windows: { folder: windows, sums: await manifest(windows, await checkWindows(windows)) } };
  for (const name of licenseFiles) await access(join(root, 'apps', 'player', 'licenses', name));
  return result;
}

export { checkMac as checkMacLibmpv, checkWindows as checkWindowsLibmpv };

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const target = process.argv[2] ?? join(root, '.cache', 'libmpv');
  try {
    const result = await prepareLibmpv(target);
    console.log('libmpv preparada en ' + target + ': ' + Object.keys(result.mac.sums).length + ' bibliotecas para Mac (arm64) y libmpv-2.dll para Windows (x64), compilaciones LGPL verificadas.');
  } catch (error) {
    console.error('✗ ' + (error instanceof Error ? error.message : String(error)));
    process.exitCode = 1;
  }
}

// Firma que .NET coloca en los ejecutables de un solo archivo, justo después de la posición de su índice.
const bundleSignature = Buffer.from([0x8b, 0x12, 0x02, 0xb9, 0x6a, 0x61, 0x20, 0x38, 0x72, 0x7b, 0x93, 0x02, 0x14, 0xd7, 0xa0, 0x32,
  0x13, 0xf5, 0xb9, 0xe6, 0xef, 0xae, 0x33, 0x18, 0xee, 0x3b, 0x2d, 0xce, 0x24, 0xb3, 0x6a, 0xae]);

/** Extrae un archivo incluido en un ejecutable de .NET de un solo archivo (formato de paquete 6). */
export async function bundledFile(exe, name) {
  const data = await readFile(exe);
  const at = data.indexOf(bundleSignature);
  if (at < 8) throw new Error(basename(exe) + ' no es un ejecutable de .NET de un solo archivo.');
  let offset = Number(data.readBigInt64LE(at - 8));
  const text = () => {
    let length = 0, shift = 0, byte;
    do { byte = data[offset++]; length |= (byte & 0x7f) << shift; shift += 7; } while (byte & 0x80);
    const value = data.toString('utf8', offset, offset + length);
    offset += length;
    return value;
  };
  const major = data.readUInt32LE(offset);
  offset += 8;
  if (major < 6) throw new Error(basename(exe) + ' usa un formato de paquete de .NET no admitido (' + major + ').');
  const count = data.readInt32LE(offset);
  offset += 4;
  text();
  offset += 8 * 5;
  for (let index = 0; index < count; index++) {
    const start = Number(data.readBigInt64LE(offset));
    const size = Number(data.readBigInt64LE(offset + 8));
    const compressed = Number(data.readBigInt64LE(offset + 16));
    offset += 25;
    if (text() !== name) continue;
    const raw = data.subarray(start, start + (compressed || size));
    const file = compressed ? inflateRawSync(raw) : raw;
    if (file.length !== size) throw new Error(name + ' está incompleto dentro de ' + basename(exe) + '.');
    return file;
  }
  return null;
}
