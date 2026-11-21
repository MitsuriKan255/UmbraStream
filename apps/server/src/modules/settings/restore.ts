import type { PrismaClient } from '@prisma/client';
import { spawn } from 'node:child_process';
import { constants, createWriteStream } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { z } from 'zod';
import type { Config } from '../../config.js';
import { HttpError } from '../../context.js';
import { execute } from '../scanning/probe.js';

export const backupName = /^UmbraStream-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z\.tar\.gz$/;
const imageName = /^[a-f0-9-]{36}\.webp$/;
const tables = ['Installation', 'User', 'Library', 'LibraryGrant', 'LibraryRoot', 'Media', 'MediaFile', 'Activity', 'Setting', 'ScanJob', 'ScanError', 'AuditLog'] as const;
const pendingPath = (config: Config) => join(config.DATA_DIR, 'restore-pending.json');
const resultPath = (config: Config) => join(config.DATA_DIR, 'restore-result.json');

async function member(archive: string, entry: string, target: string, limit: number) {
  const child = spawn('tar', ['-xOzf', archive, entry], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], signal: AbortSignal.timeout(100_000) });
  const completion = new Promise<boolean>(resolve => {
    child.once('error', () => resolve(false));
    child.once('close', code => resolve(code === 0));
  });
  let size = 0;
  const bound = new Transform({ transform(chunk, _encoding, done) {
    size += chunk.length;
    done(size > limit ? new Error('Tamaño máximo superado') : null, chunk);
  } });
  try {
    await pipeline(child.stdout, bound, createWriteStream(target, { mode: 0o600, flags: 'wx' }));
    if (!await completion || !size) throw new Error('Entrada ausente');
  } finally { if (child.exitCode === null) child.kill(); }
}

function profiles(db: DatabaseSync) {
  const users = db.prepare('SELECT username, name, role, active FROM "User" ORDER BY name LIMIT 150').all();
  const counts = (table: typeof tables[number]) => Number(db.prepare('SELECT count(*) AS count FROM "' + table + '"').get()?.count ?? 0);
  const settings = Number(db.prepare("SELECT count(*) AS count FROM Setting WHERE key NOT LIKE 'library-cover:%' AND key NOT LIKE 'work:%'").get()?.count ?? 0);
  return { users, libraryCount: counts('Library'), mediaCount: counts('Media'), activityCount: counts('Activity'), settingsCount: settings };
}
function artwork(db: DatabaseSync) {
  return db.prepare(`SELECT DISTINCT json_extract(p.value, '$.name') AS name
    FROM "Media" m, json_each(m.overrides, '$.imageSelections') p WHERE json_type(p.value, '$.name') = 'text'`)
    .all().map(row => String(row.name)).filter(file => imageName.test(file));
}
type Schema = Map<string, string>;
const tableInfo = (table: typeof tables[number]) => 'PRAGMA table_info("' + table + '")';
const columns = (rows: { name?: unknown; type?: unknown }[]) => JSON.stringify(rows.map(row => [row.name, row.type]));

export async function restoreSchema(db: PrismaClient): Promise<Schema> {
  return new Map(await Promise.all(tables.map(async table => [table,
    columns(await db.$queryRawUnsafe<{ name: string; type: string }[]>(tableInfo(table)))] as const)));
}

function startupSchema(config: Config): Schema {
  const db = new DatabaseSync(config.DATABASE_URL.slice(5).split('?')[0], { readOnly: true });
  try { return new Map(tables.map(table => [table, columns(db.prepare(tableInfo(table)).all())])); }
  finally { db.close(); }
}

function matchingSchema(expected: Schema, snapshot: DatabaseSync) {
  for (const table of tables) {
    const shape = columns(snapshot.prepare(tableInfo(table)).all());
    if (shape === '[]' || expected.get(table) !== shape) throw new Error('Esquema incompatible');
    const record = snapshot.prepare("SELECT type FROM sqlite_master WHERE name = ?").get(table);
    if (record?.type !== 'table') throw new Error('Tabla inesperada');
  }
}
async function verified(config: Config, file: string, dir: string, expected: Schema) {
  if (!backupName.test(file)) throw new HttpError(400, 'Nombre de copia no válido.');
  const archive = join(config.DATA_DIR, 'backups', file);
  const listing = await execute('tar', ['-tzf', archive], { timeout: 100_000, maxBuffer: 3 * 1024 * 1024 });
  const entries = listing.stdout.trim().split(/\r?\n/);
  if (entries.length !== new Set(entries).size || !entries.includes('manifest.json') || !entries.includes('novastream.db') ||
      entries.some(name => !['manifest.json','novastream.db','custom-artwork/'].includes(name)
        && !(name.startsWith('custom-artwork/') && imageName.test(name.slice('custom-artwork/'.length))))) throw new Error('Contenido inesperado');
  const dbPath = join(dir, 'novastream.db');
  const manifestPath = join(dir, 'manifest.json');
  await member(archive, 'manifest.json', manifestPath, 65536);
  await member(archive, 'novastream.db', dbPath, 2 * 1024 ** 3);
  const spec = z.object({ format: z.literal(1), createdAt: z.iso.datetime(), images: z.number().int().min(0).max(10000) })
    .parse(JSON.parse(await readFile(manifestPath, 'utf8')));
  const snapshot = new DatabaseSync(dbPath, { readOnly: true });
  let images: string[];
  let preview: ReturnType<typeof profiles>;
  try {
    snapshot.exec('PRAGMA trusted_schema=OFF;');
    matchingSchema(expected, snapshot);
    if (snapshot.prepare('PRAGMA integrity_check(1)').get()?.integrity_check !== 'ok' ||
        snapshot.prepare('PRAGMA foreign_key_check').get() ||
        !snapshot.prepare("SELECT id FROM User WHERE role = 'admin' AND active = 1 LIMIT 1").get()) throw new Error('Copia inconsistente');
    images = artwork(snapshot);
    preview = profiles(snapshot);
  } finally { snapshot.close(); }
  if (images.length !== spec.images || images.some(name => !entries.includes('custom-artwork/' + name))) throw new Error('Recursos incompletos');
  if (images.length) {
    await mkdir(join(dir, 'custom-artwork'), { mode: 0o700 });
    for (const name of images) await member(archive, 'custom-artwork/' + name, join(dir, 'custom-artwork', name), 8 * 1024 * 1024);
  }
  return { dbPath, images, summary: { ...preview, images: images.length, createdAt: spec.createdAt } };
}

export async function previewRestore(config: Config, file: string, schema: Schema) {
  const dir = await mkdtemp(join(config.DATA_DIR, '.restore-'));
  try { return (await verified(config, file, dir, schema)).summary; }
  catch { throw new HttpError(422, 'La copia está incompleta, dañada o usa un esquema incompatible con esta versión.'); }
  finally { await rm(dir, { recursive: true, force: true }); }
}

export async function queueRestore(config: Config, file: string, schema: Schema = startupSchema(config)) {
  await previewRestore(config, file, schema);
  await writeFile(pendingPath(config), JSON.stringify({ file }), { mode: 0o600, flag: 'wx' }).catch(error => {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new HttpError(409, 'Ya hay una restauración preparada.');
    throw error;
  });
}
export async function restoreStatus(config: Config) {
  const read = (path: string) => readFile(path, 'utf8').then(value => JSON.parse(value), () => null);
  return { pending: await read(pendingPath(config)), result: await read(resultPath(config)) };
}
export async function cancelRestore(config: Config) { await rm(pendingPath(config), { force: true }); }

export async function applyPendingRestore(config: Config) {
  const queued = await readFile(pendingPath(config), 'utf8').catch(() => null);
  if (!queued) return;
  const work = await mkdtemp(join(config.DATA_DIR, '.restore-runtime-'));
  let recovery: string | undefined;
  try {
    const { file } = z.object({ file: z.string().regex(backupName) }).parse(JSON.parse(queued));
    const candidate = await verified(config, file, work, startupSchema(config));
    const directory = join(config.DATA_DIR, 'custom-artwork');
    await mkdir(directory, { recursive: true, mode: 0o700 });
    for (const name of candidate.images) {
      const src = join(work, 'custom-artwork', name);
      const dst = join(directory, name);
      try { await copyFile(src, dst, constants.COPYFILE_EXCL); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || !(await readFile(src)).equals(await readFile(dst))) throw error;
      }
    }
    const db = new DatabaseSync(config.DATABASE_URL.slice(5).split('?')[0]);
    try {
      db.exec('PRAGMA busy_timeout=5000; PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=OFF;');
      const snapshot = join(work, 'before-restore.db');
      db.prepare('VACUUM INTO ?').run(snapshot);
      const name = 'UmbraStream-' + new Date().toISOString().replace(/[:.]/g, '-') + '.tar.gz';
      const emergency = new DatabaseSync(snapshot);
      let previousImages: string[];
      try { emergency.exec("DELETE FROM Session; DELETE FROM Setting WHERE key LIKE 'work:%';"); previousImages = artwork(emergency); }
      finally { emergency.close(); }
      const before = join(work, 'before');
      await mkdir(join(before, 'custom-artwork'), { recursive: true, mode: 0o700 });
      await rename(snapshot, join(before, 'novastream.db'));
      await Promise.all(previousImages.map(image => copyFile(join(directory, image), join(before, 'custom-artwork', image))));
      await writeFile(join(before, 'manifest.json'), JSON.stringify({ format: 1, createdAt: new Date().toISOString(), images: previousImages.length }), { mode: 0o600 });
      await execute('tar', ['-czf', join(work, name), '-C', before, 'manifest.json', 'novastream.db', 'custom-artwork'],
        { timeout: 100_000, maxBuffer: 256 * 1024 });
      await rename(join(work, name), join(config.DATA_DIR, 'backups', name));
      recovery = name;
      db.prepare('ATTACH DATABASE ? AS backup').run(candidate.dbPath);
      db.exec('BEGIN IMMEDIATE;');
      try {
        db.exec('DELETE FROM Session;');
        for (const table of [...tables].reverse()) db.exec('DELETE FROM main."' + table + '";');
        for (const table of tables) db.exec('INSERT INTO main."' + table + '" SELECT * FROM backup."' + table + '";');
        if (db.prepare('PRAGMA main.foreign_key_check').get()) throw new Error('Relaciones no válidas');
        db.exec('COMMIT;');
      } catch (error) { db.exec('ROLLBACK;'); throw error; }
    } finally { db.close(); }
    await writeFile(resultPath(config), JSON.stringify({ ok: true, file, recovery }), { mode: 0o600 });
  } catch {
    await writeFile(resultPath(config), JSON.stringify({ ok: false, recovery }), { mode: 0o600 }).catch(() => undefined);
    console.error('UmbraStream: la restauración no se pudo aplicar.');
  } finally {
    await rm(pendingPath(config), { force: true });
    await rm(work, { recursive: true, force: true });
  }
}
