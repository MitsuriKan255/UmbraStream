import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { access, chmod, copyFile, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { parse } from 'dotenv';

const root = fileURLToPath(new URL('../', import.meta.url));
const run = promisify(execFile);
const windows = process.platform === 'win32';
const suffix = windows ? '.exe' : '';
const exists = path => access(path).then(() => true, () => false);

async function settings() {
  const state = process.env.NOVASTREAM_STATE;
  if (!state || !isAbsolute(state)) throw new Error('El lanzador no indicó una carpeta de datos válida.');
  await mkdir(state, { recursive: true, mode: 0o700 });
  const config = parse(await readFile(join(state, 'config.env'), 'utf8').catch(error => {
    if (error.code === 'ENOENT') return '';
    throw error;
  }));
  const port = Number(process.env.NOVASTREAM_TRAY_PORT || config.PORT || 4330);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('El puerto debe estar entre 1024 y 65535.');
  return { state, config, port };
}

async function secret(state) {
  const file = join(state, 'session-secret');
  await writeFile(file, randomBytes(48).toString('base64url'), { flag: 'wx', mode: 0o600 }).catch(error => {
    if (error.code !== 'EEXIST') throw error;
  });
  const value = (await readFile(file, 'utf8')).trim();
  if (value.length < 32) throw new Error('El archivo de sesión de NovaStream no es válido.');
  return value;
}

async function migrate(database) {
  const migrationRoot = join(root, 'apps', 'server', 'prisma', 'migrations');
  const migrations = (await readdir(migrationRoot, { withFileTypes: true })).filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
  if (!migrations.length) throw new Error('Faltan las migraciones de NovaStream.');
  const db = new DatabaseSync(database);
  try {
    db.exec('PRAGMA busy_timeout = 7000');
    db.exec('BEGIN IMMEDIATE');
    db.exec('CREATE TABLE IF NOT EXISTS _prisma_migrations (id TEXT PRIMARY KEY NOT NULL, checksum TEXT NOT NULL, finished_at DATETIME, migration_name TEXT NOT NULL, logs TEXT, rolled_back_at DATETIME, started_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, applied_steps_count INTEGER UNSIGNED NOT NULL DEFAULT 0)');
    const applied = db.prepare('SELECT checksum, finished_at FROM _prisma_migrations WHERE migration_name = ? AND rolled_back_at IS NULL');
    const save = db.prepare("INSERT INTO _prisma_migrations (id, checksum, finished_at, migration_name, applied_steps_count) VALUES (?, ?, CURRENT_TIMESTAMP, ?, 1)");
    for (const name of migrations) {
      const sql = await readFile(join(migrationRoot, name, 'migration.sql'), 'utf8');
      const checksum = createHash('sha256').update(sql).digest('hex');
      const previous = applied.get(name);
      if (previous) {
        if (!previous.finished_at || previous.checksum !== checksum) throw new Error('La migración ' + name + ' es incompatible.');
        continue;
      }
      db.exec(sql);
      save.run(randomUUID(), checksum, name);
    }
    db.exec('COMMIT');
  } finally { db.close(); }
  if (!windows) await chmod(database, 0o600);
}

async function verifiedArchive(spec, destination) {
  let last;
  for (const address of spec.urls) {
    try {
      const response = await fetch(address, { signal: AbortSignal.timeout(210000) });
      if (!response.ok || !response.body || !response.url.startsWith('https://')) {
        await response.body?.cancel();
        throw new Error('Descarga HTTP ' + response.status);
      }
      const hash = createHash('sha256');
      let size = 0;
      await pipeline(Readable.fromWeb(response.body), new Transform({
        transform(chunk, _encoding, done) {
          size += chunk.length;
          if (size > spec.maximumBytes) { done(new Error('El archivo supera el tamaño previsto.')); return; }
          hash.update(chunk);
          done(null, chunk);
        }
      }), createWriteStream(destination, { mode: 0o600 }));
      if (hash.digest('hex') !== spec.sha256) throw new Error('La descarga no coincide con la suma oficial.');
      return;
    } catch (error) {
      last = error;
      await rm(destination, { force: true });
    }
  }
  throw last ?? new Error('El paquete de FFmpeg no está disponible.');
}

async function mediaTools(state, config) {
  const pair = folder => ['ffmpeg', 'ffprobe'].map(name => join(folder, name + suffix));
  const portable = join(state, 'FFmpeg');
  if (config.FFMPEG_PATH && config.FFPROBE_PATH && [config.FFMPEG_PATH, config.FFPROBE_PATH].every(isAbsolute)) {
    if ((await Promise.all([config.FFMPEG_PATH, config.FFPROBE_PATH].map(exists))).every(Boolean)) return [config.FFMPEG_PATH, config.FFPROBE_PATH];
    throw new Error('Revisa las rutas de FFmpeg y FFprobe en config.env.');
  }
  const bins = [portable, ...(windows ? [] : ['/opt/homebrew/bin', '/usr/local/bin']),
    ...(process.env.PATH ?? '').split(delimiter)].filter(isAbsolute);
  for (const folder of bins) {
    const paths = pair(folder);
    if ((await Promise.all(paths.map(exists))).every(Boolean)) return paths;
  }
  const specs = JSON.parse(await readFile(join(root, 'scripts', 'ffmpeg-dist.json'), 'utf8'));
  const spec = specs[process.platform + '-' + process.arch];
  if (!spec) throw new Error('FFmpeg no está disponible para esta arquitectura.');
  console.log('Descargando FFmpeg y FFprobe para NovaStream…');
  const work = await mkdtemp(join(state, '.ffmpeg-'));
  try {
    const archive = join(work, 'media-archive');
    await verifiedArchive(spec, archive);
    const tar = windows ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : '/usr/bin/tar';
    const files = await run(tar, ['-tf', archive], { timeout: 30000, maxBuffer: 4 * 1024 * 1024, windowsHide: true });
    const names = ['ffmpeg' + suffix, 'ffprobe' + suffix].map(name => {
      const found = files.stdout.split(/\r?\n/).find(entry => entry.split('/').at(-1) === name && /^(?:\.\/)?(?:[\w.-]+\/)*[\w.-]+$/.test(entry)
        && !entry.split('/').includes('..'));
      if (!found) throw new Error('Falta ' + name + ' en el paquete de FFmpeg.');
      return found;
    });
    await run(tar, ['-xf', archive, '-C', work, ...names], { timeout: 120000, windowsHide: true });
    const prepared = join(work, 'prepared');
    await mkdir(prepared, { mode: 0o700 });
    const paths = pair(prepared);
    for (const [index, path] of paths.entries()) {
      await copyFile(join(work, names[index]), path);
      if (!windows) await chmod(path, 0o700);
      await run(path, ['-version'], { timeout: 10000, windowsHide: true });
    }
    await rm(portable, { recursive: true, force: true });
    await rename(prepared, portable);
    return pair(portable);
  } catch (error) {
    throw new Error('No se pudo preparar FFmpeg: ' + error.message);
  } finally { await rm(work, { recursive: true, force: true }); }
}

async function projectRuntime(project) {
  if (!isAbsolute(project)) throw new Error('La carpeta del proyecto no es válida.');
  const values = parse(await readFile(join(project, '.env'), 'utf8'));
  for (const [key, value] of Object.entries(values)) process.env[key] ??= value;
  process.env.DATA_DIR = resolve(project, process.env.DATA_DIR ?? './data');
  const databaseUrl = process.env.DATABASE_URL ?? 'file:./data/novastream.db';
  if (!databaseUrl.startsWith('file:')) throw new Error('La base de datos del proyecto debe ser un archivo SQLite.');
  const [file, query] = databaseUrl.slice(5).split('?');
  const database = resolve(project, file);
  process.env.DATABASE_URL = 'file:' + database + (query ? '?' + query : '');
  const { loadConfig } = await import('../apps/server/dist/config.js');
  const config = loadConfig();
  if (process.argv.includes('--info')) {
    const host = config.HOST === '0.0.0.0' ? '127.0.0.1' : config.HOST === '::' ? '::1' : config.HOST;
    process.stdout.write(JSON.stringify({ url: new URL('http://' + (host.includes(':') ? '[' + host + ']' : host) + ':' + config.PORT + '/').href }));
  } else {
    await migrate(database);
    await import('../apps/server/dist/main.js');
  }
}

async function portableRuntime() {
  const { state, config, port } = await settings();
  if (process.argv.includes('--info')) {
    process.stdout.write(JSON.stringify({ url: 'http://127.0.0.1:' + port + '/' }));
  } else {
    const gate = process.env.NOVASTREAM_START_GATE;
    if (gate) {
      for (let attempt = 0; attempt < 100 && !await exists(gate); attempt++) await sleep(50);
      if (!await exists(gate)) throw new Error('No se pudo asociar el servidor a la app de bandeja.');
      await rm(gate, { force: true });
    }
    const data = join(state, 'data');
    await mkdir(data, { recursive: true, mode: 0o700 });
    const database = join(data, 'novastream.db');
    await migrate(database);
    const [ffmpeg, ffprobe] = await mediaTools(state, config);
    Object.assign(process.env, {
      HOST: '0.0.0.0', NOVASTREAM_NETWORK: 'managed', PORT: String(port), SECURE_COOKIES: 'false', PUBLIC_ORIGIN: '', SETUP_TOKEN: '', MEDIA_ROOTS: '',
      DATA_DIR: data, DATABASE_URL: 'file:' + database,
      SESSION_SECRET: await secret(state), FFMPEG_PATH: ffmpeg, FFPROBE_PATH: ffprobe,
      TMDB_TOKEN: '', FANART_PROJECT_KEY: '', FANART_PERSONAL_KEY: '', MUSICBRAINZ_CONTACT: '',
      TRANSCODE_ACCELERATION: 'auto', TRANSCODE_CONCURRENCY: '1', TRANSCODE_MAX_RESOLUTION: '2160',
      TRANSCODE_MAX_BITRATE: '30', TRANSCODE_CACHE_GB: '15', SCAN_INTERVAL_MINUTES: '60'
    });
    await import('../apps/server/dist/main.js');
  }
}

try {
  const project = process.env.NOVASTREAM_PROJECT_DIRECTORY;
  if (project && !windows) await projectRuntime(project);
  else await portableRuntime();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
