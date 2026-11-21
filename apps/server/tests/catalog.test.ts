import { copyFile, mkdtemp, mkdir, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { gzipSync } from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { shiftVtt } from '../src/modules/streaming/vtt.js';
import sharp from 'sharp';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Detail, EpisodeReview, JellyfinReview, RelocationPreview, HomeData, Library, ScanJob, User } from '../../../packages/shared';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { safePath } from '../src/modules/libraries/files.js';
import { parseNfo } from '../src/modules/metadata/nfo.js';
import { episodeName } from '../src/modules/scanning/names.js';
import { parseRange } from '../src/modules/streaming/range.js';
import { toVtt } from '../src/modules/streaming/routes.js';
import { imdbMetadata } from '../src/modules/metadata/imdb.js';
import { MetadataResolver } from '../src/modules/metadata/resolve.js';
import { applyPendingRestore, queueRestore, restoreStatus } from '../src/modules/settings/restore.js';
import { fanart } from '../src/modules/metadata/fanart.js';

describe('metadatos y rangos', () => {
  it('extrae textos XML, conserva episodios y rechaza DTD', () => {
    const parsed = parseNfo('\uFEFF<episodedetails><title>Uno &amp; Dos</title><season>2</season><episode>1</episode><plot><![CDATA[Texto]]></plot></episodedetails>');
    expect(parsed).toMatchObject({ title: 'Uno & Dos', overview: 'Texto', season: 2, episode: 1 });
    expect(() => parseNfo('<!DOCTYPE movie><movie />')).toThrow();
    expect(episodeName(join('Serie', 'Season 2', 'Serie.S02E04- Un título [822922AB].mkv')))
      .toMatchObject({ seriesPath: 'Serie', show: 'Serie', season: 2, episode: 4, title: 'Un título' });
    expect(episodeName('Serie 1x03.avi')).toMatchObject({ show: 'Serie', season: 1, episode: 3 });
    expect(episodeName(join('Serie', 'Movies', 'La película.mkv')))
      .toMatchObject({ seriesPath: 'Serie', season: 0, episode: undefined });
    expect(episodeName(join('Anime', 'Serie', 'Temporada_2', 'Episodio 4.mkv')))
      .toMatchObject({ seriesPath: join('Anime', 'Serie'), season: 2, episode: 4 });
  });
  it('valida rangos cerrados, abiertos y sufijos y convierte SRT', () => {
    expect(parseRange('bytes=3-15', 10)).toEqual({ start: 3, end: 9 });
    expect(parseRange('bytes=3-', 10)).toEqual({ start: 3, end: 9 });
    expect(parseRange('bytes=-2', 10)).toEqual({ start: 8, end: 9 });
    expect(parseRange('bytes=10-11', 10)).toBeNull();
    expect(parseRange('bytes=0-1,3-4', 10)).toBeNull();
    expect(parseRange('bytes=-0', 10)).toBeNull();
    expect(shiftVtt('WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nPasado\n\n00:00:06.000 --> 00:00:09.000\nActuales', 8))
      .toBe('WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nActuales');
    expect(toVtt('1\r\n00:00:01,000 --> 00:00:03,050\r\nPrueba')).toContain('00:00:01.000 --> 00:00:03.050');
  });
});

let app: FastifyInstance;
let temp: string;
let root: string;
let movie: string;
let session = '';
const credentials = { username: 'administrador', password: 'solo-pruebas-novastream' };
const nfo = '<movie><title>Una prueba</title><genre>Drama</genre><rating>7.6</rating><year>2024</year></movie>';

beforeAll(async () => {
  await mkdir('data', { recursive: true });
  temp = await mkdtemp(resolve('data', 'vitest-'));
  root = join(temp, 'media');
  await mkdir(root);
  movie = join(root, 'Prueba (2024).mp4');
  const config = loadConfig({ SESSION_SECRET: 'secreto-aislado-para-pruebas-locales', DATABASE_URL: 'file:' + join(temp, 'test.db'),
    DATA_DIR: join(temp, 'internal'), SCAN_INTERVAL_MINUTES: '0', MEDIA_ROOTS: root });
  const migrate = spawnSync(process.execPath, ['scripts/prisma.mjs','migrate','deploy'], {
    env: { ...process.env, DATABASE_URL: config.DATABASE_URL }, encoding: 'utf8'
  });
  if (migrate.status !== 0) throw new Error(migrate.stderr || migrate.stdout);
  const make = spawnSync(config.FFMPEG_PATH, ['-v','error','-f','lavfi','-i','testsrc2=s=320x180:r=10',
    '-f','lavfi','-i','sine=frequency=440','-t','2','-c:a','aac','-c:v','libx264','-threads','2','-movflags','+faststart',movie], { encoding: 'utf8' });
  if (make.status !== 0) throw new Error(make.stderr || 'FFmpeg es necesario para las pruebas.');
  await copyFile(movie, join(temp, 'fixture.mp4'));
  await writeFile(join(root, 'Prueba (2024).nfo'), nfo);
  await writeFile(join(root, 'Prueba (2024).es.srt'), '1\n00:00:00,300 --> 00:00:01,800\nSubtítulo\n');
  await writeFile(join(temp, 'fuera.txt'), 'privado');
  await symlink(join(temp,'fuera.txt'), join(root,'enlace.mp4'));
  app = await createApp(config, { static: false, logger: false });
}, 20000);

afterAll(async () => {
  if (app) await app.close();
  if (temp) await rm(temp, { force: true, recursive: true });
});

function req(method: HTTPMethods, url: string, payload?: object, token = session, headers: Record<string,string> = {}) {
  return app.inject({ method, url, payload, headers: { host: 'localhost', ...(token ? { cookie: token } : {}), ...headers } });
}

async function waitForScan(libraryId: string, mode?: string, token = session, status = 'completed') {
  if (mode) expect((await req('POST', '/api/libraries/' + libraryId + '/scan', { mode }, token)).statusCode).toBe(202);
  let current: ScanJob | undefined;
  await expect.poll(async () => {
    const data = (await req('GET','/api/jobs', undefined, token)).json<ScanJob[]>();
    current = data.find(job => job.libraryId === libraryId);
    return current?.status;
  }, { timeout: 12000, interval: 100 }).toBe(status);
  return current!;
}
function authToken(response: Awaited<ReturnType<typeof req>>) { return response.cookies[0].name + '=' + response.cookies[0].value; }

it('indexa archivos reales, protege la reproducción y conserva progreso y metadatos al reescanear', async () => {
  expect((await req('GET','/api/libraries',undefined,'')).statusCode).toBe(401);
  expect((await req('GET','/api/setup')).json().required).toBe(true);
  const fromLan = await app.inject({ method: 'POST', url: '/api/setup', remoteAddress: '192.168.1.40',
    headers: { host: '192.168.1.20:4330' }, payload: { ...credentials, name: 'Intruso' } });
  expect(fromLan.statusCode).toBe(403);
  const create = await req('POST','/api/setup',{ ...credentials, name: 'Administradora' });
  expect(create.statusCode).toBe(201);
  expect(create.headers['set-cookie']).toMatch(/HttpOnly/);
  session = authToken(create);
  expect((await req('POST','/api/setup',{ ...credentials, name: 'Duplicado' })).statusCode).toBe(409);
  expect((await req('POST','/api/libraries',{ name: 'Ajena', kind: 'movie', roots: [root] },session,{ origin:'https://otro.test' })).statusCode).toBe(403);
  await expect(safePath(root, '../fuera.txt')).rejects.toThrow('Archivo no disponible.');
  await expect(safePath(root, 'enlace.mp4')).rejects.toThrow('Archivo no disponible.');

  const created = await req('POST','/api/libraries',{ name: 'Películas', kind: 'movie', roots: [root], externalMetadata: false });
  expect(created.statusCode).toBe(201);
  const lib = created.json<Library>();
  expect((await waitForScan(lib.id)).processed).toBe(1);
  expect((await req('POST','/api/libraries',{ name: 'Ruta repetida', kind: 'movie', roots: [root], externalMetadata: false })).statusCode).toBe(409);
  const catalog = await req('GET','/api/media?library=' + lib.id + '&genre=Drama&year=2024&rating=7');
  const [item] = catalog.json().items;
  expect(item).toMatchObject({ title: 'Una prueba', rating: 7.6, playable: true });
  const filmSearch = await req('GET', '/api/search?' + new URLSearchParams({ q: 'ÚNA PRUEBA 2024', kind: 'movie' }));
  expect(filmSearch.json()).toEqual({ total: 1, items: [{ id: item.id, title: 'Una prueba', kind: 'movie', year: 2024, artwork: '/api/playback/' + item.id + '/art/poster' }] });
  expect((await req('GET', '/api/search?q=prueba&kind=show')).json()).toEqual({ total: 0, items: [] });
  const detail = (await req('GET','/api/media/' + item.id)).json<Detail>();
  expect(detail.duration).toBeGreaterThan(1);
  const base = '/api/playback/' + item.id;
  const range = await req('GET',base + '/file',undefined,session,{ range:'bytes=0-15' });
  expect(range.statusCode).toBe(206);
  expect(range.rawPayload).toHaveLength(16);
  expect((await req('GET',base + '/file',undefined,'')).statusCode).toBe(401);
  const manifest = (await req('GET',base)).json();
  expect(manifest.subtitles).toHaveLength(1);
  expect((await req('GET',manifest.subtitles[0].src)).body).toContain('WEBVTT');
  const remux = await req('POST', base + '/hls', { remux: true, supported: ['h264'] });
  expect(remux.statusCode, remux.body).toBe(202);
  const task = remux.json();
  await expect.poll(async () => (await req('GET', task.status)).json().state).toBe('ready');
  expect((await req('GET', task.status)).json()).toMatchObject({ remux: true, codec: 'h264', encoder: 'copy', audioCopied: true });
  expect((await req('GET', task.manifest)).body).toContain('avc1');
  expect((await req('PATCH','/api/media/' + item.id,{ title: 'Título corregido' })).statusCode).toBe(200);
  expect((await req('PATCH','/api/me/media/' + item.id,{ watchlist: true, favorite: true })).statusCode).toBe(200);
  expect((await req('PUT','/api/me/progress/' + item.id,{ position: 1, duration: 2 })).json().position).toBe(1);

  const guestBody = { name: 'Visita', username: 'visita', password: 'cuenta-para-pruebas', role: 'guest', active: true, libraries: [] };
  const guest = (await req('POST','/api/users',guestBody)).json<User>();
  const guestSession = authToken(await req('POST','/api/auth/login',{ username: guestBody.username, password: guestBody.password },''));
  expect((await req('GET',base + '/file',undefined,guestSession)).statusCode).toBe(404);
  expect((await req('GET', '/api/search?q=titulo+corregido', undefined, guestSession)).json()).toEqual({ total: 0, items: [] });
  expect((await req('GET','/api/admin/logs',undefined,guestSession)).statusCode).toBe(403);
  expect((await req('PATCH','/api/users/' + guest.id,{ libraries: [lib.id] })).statusCode).toBe(200);
  expect((await req('GET',base,undefined,guestSession)).statusCode).toBe(200);
  expect((await req('GET', '/api/search?q=titulo+corregido', undefined, guestSession)).json().total).toBe(1);
  expect((await req('GET','/api/me/watchlist',undefined,guestSession)).json().total).toBe(0);
  expect((await req('GET','/api/me/watchlist')).json().total).toBe(1);
  expect((await req('PATCH','/api/users/' + guest.id,{ active: false })).statusCode).toBe(200);
  expect((await req('GET',base,undefined,guestSession)).statusCode).toBe(401);

  await writeFile(join(root, 'Prueba (2024).nfo'), nfo.replace('2024', '2025'));
  await waitForScan(lib.id, 'incremental');
  const rescanned = (await req('GET','/api/media/' + item.id)).json<Detail>();
  expect(rescanned).toMatchObject({ title: 'Título corregido', year: 2025, activity: { position: 1 } });
  expect((await req('PATCH','/api/media/' + item.id,{ reset: true })).json().title).toBe('Una prueba');
  const variant = join(root, 'Prueba (2025) - 720p.mp4');
  const secondNfo = join(root, 'Prueba (2025) - 720p.nfo');
  await copyFile(movie, variant);
  await writeFile(secondNfo, nfo.replace('2024', '2025'));
  expect((await waitForScan(lib.id, 'incremental')).processed).toBe(2);
  expect((await req('GET', '/api/media?library=' + lib.id)).json()).toMatchObject({ total: 1, items: [{ id: item.id, activity: { position: 1 } }] });
  expect((await waitForScan(lib.id, 'full')).processed).toBe(2);
  const db = new PrismaClient({ datasourceUrl: 'file:' + join(temp, 'test.db') });
  try {
    const files = await db.mediaFile.findMany({ where: { mediaId: item.id }, orderBy: { id: 'asc' } });
    expect(files).toHaveLength(2);
    await rm(join(root, files[0].relativePath));
    expect((await req('GET', base + '/file', undefined, session, { range: 'bytes=0-15' })).statusCode).toBe(206);
    const version = (await req('GET', base + '?version=' + files[1].id)).json();
    expect(version).toMatchObject({ fileId: files[1].id, versions: expect.arrayContaining([expect.objectContaining({ id: files[1].id })]) });
    await copyFile(join(root, files[1].relativePath), join(root, files[0].relativePath));
    const split = await req('POST', '/api/media/' + item.id + '/versions/' + files[0].id + '/separate');
    expect(split.statusCode, split.body).toBe(200);
    expect((await waitForScan(lib.id, 'full')).processed).toBe(2);
    expect((await req('GET', '/api/media?library=' + lib.id)).json()).toMatchObject({ total: 2 });
    expect((await req('GET', '/api/media/' + item.id)).json()).toMatchObject({ activity: { position: 1 } });
    expect((await req('GET', '/api/media/' + split.json().id)).json()).toMatchObject({ versions: [expect.objectContaining({ id: files[0].id })] });
    await rm(join(root, files[0].relativePath));
    await rm(join(root, files[1].relativePath));
  } finally { await db.$disconnect(); }
  await rm(secondNfo);
  expect((await waitForScan(lib.id, 'incremental', session, 'completed_with_errors')).processed).toBe(0);
  expect((await req('GET','/api/media/' + item.id)).statusCode).toBe(200);
  const guarded = (await req('GET', '/api/admin/dashboard')).json().health.find((entry: { id: string }) => entry.id === lib.id);
  expect(guarded.scan.errors[0].message).toContain('Se conservó el catálogo.');

  const tune = spawnSync('ffmpeg', ['-v','error','-f','lavfi','-i','sine=frequency=440:duration=12',
    '-metadata','title=Prueba musical','-metadata','artist=Nova','-metadata','album=Álbum de prueba',
    '-metadata','track=2/6','-metadata','date=2025','-metadata','genre=Ambient',join(root,'prueba.flac')], { encoding: 'utf8' });
  expect(tune.status, tune.stderr).toBe(0);
  await sharp({ create: { width: 240, height: 144, channels: 3, background: '#281848' } })
    .jpeg().withMetadata({ orientation: 6 }).toFile(join(root,'imagen.jpg'));

  const music = (await req('POST','/api/libraries',{ name: 'Música', kind: 'music', roots: [root], externalMetadata: false })).json<Library>();
  const photos = (await req('POST','/api/libraries',{ name: 'Fotos', kind: 'photo', roots: [root], externalMetadata: false })).json<Library>();
  expect((await waitForScan(music.id)).processed).toBe(1);
  expect((await waitForScan(photos.id)).processed).toBe(1);
  const [album] = (await req('GET','/api/media?library=' + music.id)).json().items;
  expect(album).toMatchObject({ title: 'Álbum de prueba', artist: 'Nova', year: 2025 });
  const [track] = (await req('GET','/api/media/' + album.id)).json<Detail>().children;
  expect(track).toMatchObject({ title: 'Prueba musical', track: 2, playable: true, genres: ['Ambient'] });
  expect((await req('PUT', '/api/me/progress/' + track.id, { position: 5, duration: 12 })).statusCode).toBe(200);
  const home = (await req('GET', '/api/home')).json<HomeData>();
  expect(home.listening).toMatchObject([{ id: track.id, activity: { position: 5 } }]);
  expect(home.resume.some(item => item.id === track.id)).toBe(false);
  expect(home.recentByLibrary.find(row => row.libraryId === music.id)?.items).toMatchObject([{ id: album.id }]);
  const [gallery] = (await req('GET','/api/media?library=' + photos.id)).json().items;
  const [photo] = (await req('GET','/api/media/' + gallery.id)).json<Detail>().children;
  expect(photo).toMatchObject({ title: 'imagen', orientation: 6 });
  const image = await req('GET','/api/playback/' + photo.id + '/art/original');
  expect(image.statusCode).toBe(200);
  expect(await sharp(image.rawPayload).metadata()).toMatchObject({ width: 144, height: 240 });
});

it('prepara copias y vistas previas, conserva el progreso oculto y valida una restauración completa', async () => {
  const account = (await req('GET', '/api/auth/me')).json<User>();
  const library = (await req('GET', '/api/libraries')).json<Library[]>().find(row => row.kind === 'movie')!;
  const movies = join(root, 'Película para trabajo');
  await mkdir(join(movies, 'Trailers'), { recursive: true });
  const edition = 'Película para trabajo (2025) {edition-Extendida}';
  const normal = 'Película para trabajo (2025)';
  const xml = '<movie><title>Película para trabajo</title><year>2025</year></movie>';
  for (const name of [edition, normal]) {
    await copyFile(join(temp, 'fixture.mp4'), join(movies, name + '.mp4'));
    await writeFile(join(movies, name + '.nfo'), xml);
  }
  await copyFile(join(temp, 'fixture.mp4'), join(movies, 'Trailers', 'Tráiler.mp4'));
  await waitForScan(library.id, 'full');
  const catalog = (await req('GET', '/api/media?kind=movie&q=Pel%C3%ADcula+para+trabajo')).json();
  expect(catalog.total).toBe(2);
  const item = catalog.items.find((row: Detail) => !row.edition);
  const details = await req('GET', '/api/media/' + item.id);
  expect(details.statusCode, details.body).toBe(200);
  expect(details.json()).toMatchObject({ editions: [{ edition: 'Extendida' }], extras: [{ extraType: 'Tráiler' }] });
  const base = '/api/playback/' + item.id;
  const activeTab = '00'.repeat(16);
  expect((await req('PUT', '/api/me/playback-session', {
    tab: activeTab, device: 'Chromium de prueba', mediaId: item.id, mode: 'direct', paused: false, position: 1
  })).statusCode).toBe(204);
  expect((await req('GET', '/api/admin/dashboard')).json().playbackSessions).toMatchObject([{ mediaId: item.id, mode: 'direct', device: 'Chromium de prueba' }]);
  expect((await req('DELETE', '/api/me/playback-session/' + activeTab)).statusCode).toBe(204);
  expect((await req('PUT', '/api/me/progress/' + item.id, { position: 1, duration: 2 })).statusCode).toBe(200);
  expect((await req('PUT', '/api/me/home/hidden/' + item.id)).statusCode).toBe(204);
  expect((await req('GET', '/api/me/preferences')).json().options.hiddenResume).toContain(item.id);
  expect((await req('GET', '/api/media/' + item.id)).json().activity.position).toBe(1);

  const jpeg = await sharp({ create: { width: 20, height: 10, background: '#778899', channels: 3 } }).jpeg().toBuffer();
  expect((await req('PUT', '/api/libraries/' + library.id + '/cover', { image: jpeg.toString('base64') })).statusCode).toBe(204);
  const cover = (await req('GET', '/api/home')).json().libraries.find((row: Library) => row.id === library.id).cover;
  expect((await req('GET', cover)).headers['content-type']).toMatch(/image\/webp/);

  let pinned = '';
  for (const kind of ['preview', 'optimized', 'offline'] as const) {
    const reply = await req('POST', '/api/media/' + item.id + '/work', { kind, resolution: 720 });
    expect(reply.statusCode, reply.body).toBe(202);
    const task = reply.json();
    await expect.poll(async () => (await req('GET', '/api/me/work')).json().tasks.find((row: { id: string }) => row.id === task.id)?.state, {
      timeout: 14000, interval: 250
    }).toBe('ready');
    if (kind === 'preview') {
      expect((await req('GET', base + '/preview?second=0')).headers['content-type']).toMatch(/image\/jpeg/);
    } else {
      const ready = (await req('GET', base + '?version=' + task.id)).json();
      expect(ready).toMatchObject({ fileId: task.id, video: 'h264', generated: true, progressVersion: task.sourceId });
      const file = await req('GET', ready.direct, undefined, session, { range: 'bytes=0-15' });
      expect(file.statusCode).toBe(206);
      expect(file.rawPayload.toString()).toContain('ftyp');
      if (kind === 'optimized') {
        pinned = task.id;
        expect((await req('PUT', '/api/admin/work/' + pinned + '/pin', { pinned: true })).statusCode).toBe(200);
        const manifest = (await req('GET', base)).json();
        expect(manifest.versions.some((version: { id: string }) => version.id === task.id)).toBe(true);
      }
    }
  }

  const usage = '/api/admin/storage/cache';
  expect((await req('GET', usage)).json()).toMatchObject({
    previews: { files: 1 }, optimized: { files: 1, pinnedFiles: 1 }, offline: { files: 1 }
  });
  expect((await req('POST', usage + '/clean', { category: 'optimized' })).json()).toEqual({ files: 0, bytes: 0 });
  expect((await req('DELETE', '/api/me/work/' + pinned)).statusCode).toBe(409);
  expect((await req('PUT', '/api/admin/work/' + pinned + '/pin', { pinned: false })).statusCode).toBe(200);
  expect((await req('POST', usage + '/clean', { category: 'optimized' })).json()).toMatchObject({ files: 1 });
  expect((await req('POST', usage + '/clean', { category: 'previews' })).json()).toMatchObject({ files: 1 });
  expect((await req('GET', usage)).json()).toMatchObject({ previews: { files: 0 }, optimized: { files: 0 }, offline: { files: 1 } });

  const archive = await req('POST', '/api/admin/backups');
  expect(archive.statusCode, archive.body).toBe(201);
  const name = archive.json().name;
  const route = '/api/admin/backups/' + name;
  const preview = await req('GET', route + '/preview');
  expect(preview.statusCode, preview.body).toBe(200);
  expect(preview.json()).toMatchObject({ libraryCount: expect.any(Number), activityCount: expect.any(Number),
    users: expect.arrayContaining([expect.objectContaining({ username: account.username, name: account.name })]) });
  expect((await req('POST', route + '/restore', { confirmed: false })).statusCode).toBe(400);
  expect((await req('POST', route + '/restore', { confirmed: true })).statusCode).toBe(202);
  expect((await req('GET', '/api/admin/backups/restore/status')).json().pending).toEqual({ file: name });
  expect((await req('DELETE', '/api/admin/backups/restore/status')).statusCode).toBe(204);

  const isolated = await mkdtemp(join(temp, 'restore-'));
  const clone = join(isolated, 'catalog.db');
  const snapshot = spawnSync('tar', ['-xOzf', join(temp, 'internal', 'backups', name), 'novastream.db'], { maxBuffer: 4 * 1024 * 1024 });
  expect(snapshot.status).toBe(0);
  await writeFile(clone, snapshot.stdout);
  const before = new DatabaseSync(clone);
  try { before.prepare('UPDATE User SET name = ? WHERE id = ?').run('Cambio posterior', account.id); } finally { before.close(); }
  await mkdir(join(isolated, 'backups'));
  await copyFile(join(temp, 'internal', 'backups', name), join(isolated, 'backups', name));
  const config = loadConfig({ SESSION_SECRET: 'solo-persistencia-pruebas-restore-aislada', DATA_DIR: isolated, DATABASE_URL: 'file:' + clone });
  await queueRestore(config, name);
  await applyPendingRestore(config);
  expect(await restoreStatus(config)).toMatchObject({ pending: null, result: { ok: true, recovery: expect.any(String) } });
  const after = new DatabaseSync(clone);
  try {
    expect(after.prepare('SELECT name FROM User WHERE id = ?').get(account.id)).toMatchObject({ name: account.name });
    expect(after.prepare('SELECT count(*) AS total FROM Session').get()).toMatchObject({ total: 0 });
  } finally { after.close(); }
}, 45000);

it('ordena los metadatos por campo y las imágenes por tipo, con IMDb oficial sin conexión', async () => {
  const directory = await mkdtemp(join(temp, 'imdb-'));
  await Promise.all([
    writeFile(join(directory, 'title.basics.tsv.gz'), gzipSync('tconst\ttitleType\tprimaryTitle\toriginalTitle\tisAdult\tstartYear\tendYear\truntimeMinutes\tgenres\n' +
      'tt0000010\tmovie\tFicha IMDb\tOriginal\t0\t2025\t\\N\t90\tAnimation,Drama\n' +
      'tt0000020\tmovie\tFicha IMDb\tOriginal\t0\t2016\t\\N\t80\tAnimation\n')),
    writeFile(join(directory, 'title.ratings.tsv.gz'), gzipSync('tconst\taverageRating\tnumVotes\ntt0000010\t8.4\t42\n'))
  ]);
  const imported = spawnSync(process.execPath, ['--import', 'tsx', 'apps/server/src/modules/metadata/imdb-import.ts', directory, directory], { encoding: 'utf8' });
  expect(imported.status, imported.stderr).toBe(0);
  expect(imdbMetadata(directory, 'movie', { title: 'Ficha IMDb' })).toEqual({});
  expect(imdbMetadata(directory, 'movie', { title: 'Ficha IMDb', year: 2025 })).toMatchObject({ imdbId: 'tt0000010', rating: 8.4 });

  const tmdb = 'https://image.tmdb.org/t/p/w500/poster.jpg';
  const anime = 'https://s4.anilist.co/file/anilistcdn/media/anime/banner/1.jpg';
  const fanart = 'https://assets.fanart.tv/fanart/movies/12/logo/one.png';
  const mock = vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
    const url = new URL(String(input));
    if (url.hostname === 'api.themoviedb.org') return Response.json({ id: 12, title: 'Ficha TMDB', imdb_id: 'tt0000010', poster_path: '/poster.jpg', overview: '' });
    if (url.hostname === 'graphql.anilist.co') return Response.json({ data: { Page: { media: [{ id: 1, title: { romaji: 'Original', english: 'Ficha AniList' },
      format: 'MOVIE', countryOfOrigin: 'JP', startDate: { year: 2025 }, description: 'Sinopsis AniList', averageScore: 95, bannerImage: anime }] } } });
    if (url.hostname === 'webservice.fanart.tv') return Response.json({ hdmovielogo: [{ url: fanart }], movieposter: [{ url: fanart }], moviebackground: [{ url: fanart }] });
    throw new Error('Proveedor inesperado');
  });
  try {
    const resolver = new MetadataResolver(directory, { tmdbToken: 'test', tvmazeEnabled: false, anilistEnabled: true, imdbEnabled: true,
      fanartKey: 'test', metadataPriority: 'provider', artworkPriority: 'provider' }, 'es');
    const result = await resolver.collection('movie', { title: 'Original', year: 2025, tmdbId: '12' }, action => action());
    expect(result.remote).toMatchObject({ title: 'Ficha TMDB', provider: 'tmdb', rating: 8.4, overview: 'Sinopsis AniList' });
    expect(result.artwork).toMatchObject({ artwork: tmdb, backdrop: anime, logo: fanart });
    expect(result.artwork.images?.poster?.map(option => option.source)).toEqual(['tmdb', 'fanart']);
  } finally { mock.mockRestore(); }
});

it('encuentra logotipos fuera del idioma preferido y los aplica sin reescanear', async () => {
  const required = (await req('GET', '/api/setup')).json().required;
  const login = required ? await req('POST', '/api/setup', { ...credentials, name: 'Administradora' }, '') : await req('POST', '/api/auth/login', credentials, '');
  const auth = authToken(login);
  const db = new PrismaClient({ datasourceUrl: 'file:' + join(temp, 'test.db') });
  const png = await sharp({ create: { width: 192, height: 72, channels: 4, background: '#11224488' } }).png().toBuffer();
  const imageSearches: URL[] = [];
  const mock = vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
    const url = new URL(String(input));
    if (url.hostname === 'api.themoviedb.org') {
      if (url.pathname.endsWith('/images')) {
        imageSearches.push(url);
        return Response.json({ logos: [{ file_path: '/Japanese.svg', iso_639_1: 'ja', width: 192, height: 72 }] });
      }
      return Response.json({ id: 199, name: 'Título local', images: { logos: [] } });
    }
    if (url.href === 'https://image.tmdb.org/t/p/w500/Japanese.png') return new Response(new Uint8Array(png));
    return new Response(null, { status: 404 });
  });
  try {
    await req('PATCH', '/api/admin/settings', { tmdbToken: 'read-access-test', tvmazeEnabled: false }, auth);
    const library = await db.library.create({ data: { kind: 'show', name: 'Logotipos', language: 'en-US', externalMetadata: true } });
    const item = await db.media.create({ data: { libraryId: library.id, identity: 'show:logo-test', title: 'Título local', kind: 'show', details: { tmdbId: '199' } } });
    expect((await req('GET', '/api/media/' + item.id, undefined, auth)).json()).toMatchObject({ lookupLogo: true, logo: null });
    const header = await req('GET', '/api/playback/' + item.id + '/art/logo', undefined, auth);
    expect(header.statusCode).toBe(200);
    expect(await sharp(header.rawPayload).metadata()).toMatchObject({ format: 'png', hasAlpha: true, width: 192 });
    const editor = '/api/media/' + item.id + '/artwork/logo/options';
    for (const query of ['', '?languages=all']) {
      const options = (await req('GET', editor + query, undefined, auth)).json();
      expect(options.items).toMatchObject([{ language: 'ja', source: 'tmdb' }]);
      expect(options.warnings).toContain('Configura una clave de Fanart.tv en Administración → Metadatos.');
    }
    expect(imageSearches).toHaveLength(3);
    expect(imageSearches.every(url => url.search === '')).toBe(true);
  } finally {
    mock.mockRestore();
    await req('PATCH', '/api/admin/settings', { tmdbToken: '', tvmazeEnabled: true }, auth);
    await db.$disconnect();
  }
});

it('busca los logotipos de Fanart.tv con una clave personal y otra identidad cuando falta la primera', async () => {
  const requests: { path: string; source: string | null; personal: string | null; project: string | null }[] = [];
  const mock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    requests.push({ path: url.pathname, source: url.searchParams.get('source'), personal: headers.get('client-key'), project: headers.get('api-key') });
    return url.searchParams.get('source') === 'tvdb' ? new Response(null, { status: 404 })
      : Response.json({ hdtvlogo: [{ url: 'https://assets.fanart.tv/fanart/tv/456/hdtvlogo/one.png', lang: 'ja' }] });
  });
  try {
    const image = await fanart('tv', { tvdbId: '12', tmdbId: '99' }, 'en', '', 'personal-test');
    expect(image.images?.logo).toMatchObject([{ source: 'fanart', language: 'ja' }]);
    expect(requests).toEqual([
      { path: '/v3.2/tv/12', source: 'tvdb', personal: 'personal-test', project: null },
      { path: '/v3.2/tv/99', source: 'tmdb', personal: 'personal-test', project: null }
    ]);
  } finally { mock.mockRestore(); }
});

it('usa la siguiente imagen disponible y permite fijar una alternativa del proveedor', async () => {
  const required = (await req('GET', '/api/setup')).json().required;
  const login = required ? await req('POST', '/api/setup', { ...credentials, name: 'Administradora' }, '') : await req('POST', '/api/auth/login', credentials, '');
  const auth = authToken(login);
  const db = new PrismaClient({ datasourceUrl: 'file:' + join(temp, 'test.db') });
  const primary = 'https://image.tmdb.org/t/p/w500/primary.jpg';
  const fallback = 'https://s4.anilist.co/file/anilistcdn/cover.jpg';
  const fallbackBuffer = await sharp({ create: { width: 144, height: 220, channels: 3, background: 'navy' } }).jpeg().toBuffer();
  const mock = vi.spyOn(globalThis, 'fetch').mockImplementation(async input => String(input) === fallback
    ? new Response(new Uint8Array(fallbackBuffer)) : new Response(null, { status: 404 }));
  try {
    const library = await db.library.create({ data: { kind: 'movie', name: 'Imágenes de prueba', externalMetadata: true } });
    const item = await db.media.create({ data: { libraryId: library.id, identity: 'movie:art-test', title: 'Prueba de imágenes', kind: 'movie', artwork: primary,
      genres: '|Drama|', details: { remoteImagesFirst: true, images: { poster: [{ source: 'tmdb', url: primary }, { source: 'anilist', url: fallback }] } } } });
    const similar = await db.media.create({ data: { libraryId: library.id, identity: 'movie:similar-test', title: 'Relacionado', kind: 'movie', genres: '|Drama|', details: {} } });
    expect((await req('GET', '/api/media/' + item.id + '/related', undefined, auth)).json()).toEqual(expect.arrayContaining([expect.objectContaining({ id: similar.id })]));
    const automatic = await req('GET', '/api/playback/' + item.id + '/art/poster', undefined, auth);
    expect(automatic.statusCode).toBe(200);
    expect(await sharp(automatic.rawPayload).metadata()).toMatchObject({ width: 144 });
    const editor = '/api/media/' + item.id + '/artwork/poster';
    const options = (await req('GET', editor + '/options', undefined, auth)).json().items;
    expect(options.map((row: { source: string }) => row.source)).toEqual(['tmdb', 'anilist']);
    expect((await req('PUT', editor, { choice: options[1].id }, auth)).statusCode).toBe(204);
    expect((await req('GET', '/api/media/' + item.id, undefined, auth)).json()).toMatchObject({ artSelections: { poster: 'anilist' } });
  } finally { mock.mockRestore(); await db.$disconnect(); }
});

it('reúne los especiales del catálogo antiguo y conserva las versiones y la actividad', async () => {
  const db = new PrismaClient({ datasourceUrl: 'file:' + join(temp, 'test.db') });
  try {
    const required = (await req('GET', '/api/setup')).json().required;
    const login = required
      ? await req('POST', '/api/setup', { ...credentials, name: 'Administradora' }, '')
      : await req('POST', '/api/auth/login', credentials, '');
    const token = authToken(login);
    const account = (await req('GET', '/api/auth/me', undefined, token)).json<User>();
    const seriesRoot = join(root, 'series');
    await mkdir(seriesRoot);
    const library = await db.library.create({ data: { kind: 'show', name: 'Catálogo antiguo', externalMetadata: false,
      roots: { create: { path: seriesRoot } } }, include: { roots: true } });
    const rootId = library.roots[0].id;
    const libraryId = library.id;
    const original = await db.media.create({ data: { libraryId, kind: 'show', identity: 'show:' + rootId + '/Serie',
      title: 'Serie', year: 2024, details: { title: 'Serie', year: 2024 } } });
    const special = await db.media.create({ data: { libraryId, kind: 'show', identity: original.identity + '/Movies',
      title: 'Serie', details: { title: 'Serie' }, activity: { create: { userId: account.id, favorite: true } } } });
    const make = (title: string, relativePath: string, parentId = original.id, position = 0) => db.media.create({ data: {
      kind: 'episode', libraryId, parentId, title, season: 1, episode: 1, identity: rootId + '/' + relativePath, details: { title },
      files: { create: { rootId, relativePath, mime: 'video/mp4', size: 1, modifiedMs: 1, duration: 22, technical: {} } },
      ...(position ? { activity: { create: { userId: account.id, position, duration: 22, playedAt: new Date() } } } : {})
    } });
    await make('Primer episodio', 'Serie/Season 1/S01E01.mp4');
    await make('Primer episodio', 'Serie/Season 1/S01E01 - 1080p.mp4', original.id, 17);
    await make('Otro vídeo con el mismo número', 'Serie/Season 1/ambiguous.mp4');
    const film = await make('La película', 'Serie/Movies/Película.mp4', special.id);
    const job = (await req('POST', '/api/libraries/' + libraryId + '/scan', { mode: 'organize' }, token)).json<ScanJob>();
    await expect.poll(async () => (await req('GET', '/api/jobs/' + job.id, undefined, token)).json<ScanJob>().status).toBe('completed');
    const detail = (await req('GET', '/api/media/' + original.id, undefined, token)).json<Detail>();
    expect((await req('GET', '/api/search?q=primer+episodio', undefined, token)).json()).toEqual({ total: 0, items: [] });
    expect((await req('GET', '/api/media?q=primer+episodio', undefined, token)).json()).toEqual({ total: 0, items: [], offset: 0 });
    expect((await req('GET', '/api/search?q=serie&kind=show', undefined, token)).json()).toMatchObject({ total: 1, items: [{ id: original.id, kind: 'show' }] });
    expect(detail.activity?.favorite).toBe(true);
    expect(detail.children).toHaveLength(3);
    expect(detail.children).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: film.id, title: 'La película', season: 0, episode: null }),
      expect.objectContaining({ title: 'Primer episodio', activity: expect.objectContaining({ position: 17 }) })
    ]));
    const episode = detail.children.find(child => child.title === 'Primer episodio')!;
    const specials = (await req('GET', '/api/media/' + original.id + '?season=0&limit=1', undefined, token)).json<Detail>();
    expect(specials).toMatchObject({ seasons: [{ number: 0, count: 1 }, { number: 1, count: 2 }],
      selectedSeason: 0, children: [{ id: film.id }], continueItem: { id: episode.id } });
    expect(await db.mediaFile.count({ where: { mediaId: episode.id } })).toBe(2);
    expect((await req('GET', '/api/media?library=' + libraryId, undefined, token)).json().total).toBe(1);
    const normalPath = join(seriesRoot, 'Serie', 'Season 1');
    const moviePath = join(seriesRoot, 'Serie', 'Movies');
    await Promise.all([mkdir(normalPath, { recursive: true }), mkdir(moviePath, { recursive: true })]);
    await Promise.all([
      copyFile(join(temp, 'fixture.mp4'), join(normalPath, 'S01E01.mp4')),
      copyFile(join(temp, 'fixture.mp4'), join(moviePath, 'Película.mp4')),
      writeFile(join(normalPath, 'S01E01.nfo'), '<episodedetails><title>Primer episodio</title><season>1</season><episode>1</episode></episodedetails>'),
      writeFile(join(moviePath, 'Película.nfo'), '<movie><title>La película</title></movie>'),
      writeFile(join(seriesRoot, 'Serie', 'tvshow.nfo'), '<tvshow><title>Serie</title><year>2024</year></tvshow>')
    ]);
    const logo = await sharp({ create: { width: 240, height: 80, channels: 4, background: '#11224477' } }).png().toBuffer();
    await writeFile(join(seriesRoot, 'Serie', 'clearlogo.png'), logo);
    expect((await waitForScan(libraryId, 'full', token)).processed).toBe(2);
    expect((await req('GET', '/api/media?library=' + libraryId, undefined, token)).json().total).toBe(1);
    const rescanned = (await req('GET', '/api/media/' + original.id, undefined, token)).json<Detail>();
    const shelf = { id: 'abcd0123456789ef', name: 'Especiales sin ver', kind: 'special', genre: '', library: libraryId, unwatched: true, uhd: false, order: 'recent' };
    expect((await req('PATCH', '/api/me/preferences', { savedShelves: [shelf] }, token)).statusCode).toBe(200);
    const oldOrder = ['resume', 'nextUp', 'recentEpisodes', 'libraries', 'recent', 'recommended'];
    const key = 'profile:' + account.id;
    const previous = await db.setting.findUniqueOrThrow({ where: { key } });
    await db.setting.update({ where: { key }, data: { value: JSON.stringify({
      homeSections: oldOrder.filter(section => section !== 'recentEpisodes'), featured: true, theme: 'blue', savedShelves: [shelf]
    }) } });
    expect((await req('GET', '/api/me/preferences', undefined, token)).json().options).toMatchObject({
      homeSections: ['libraries', 'resume', 'listening', 'nextUp', 'recent'], featured: true, theme: 'blue', savedShelves: [shelf]
    });
    expect((await req('PATCH', '/api/me/preferences', { homeSections: oldOrder }, token)).statusCode).toBe(200);
    expect((await req('GET', '/api/me/preferences', undefined, token)).json().options.homeSections).toEqual(oldOrder);
    await db.setting.update({ where: { key }, data: { value: previous.value } });
    const home = (await req('GET', '/api/home', undefined, token)).json<HomeData>();
    expect(home.recentByLibrary.find(row => row.libraryId === libraryId)?.items).toMatchObject([{ id: original.id, unplayedEpisodes: 2 }]);
    expect(home.pinned).toMatchObject([{ name: 'Especiales sin ver', items: [{ id: film.id }] }]);
    const review = (await req('GET', '/api/admin/metadata/review?issue=overview', undefined, token)).json();
    expect(review.items).toEqual(expect.arrayContaining([expect.objectContaining({ id: original.id })]));
    expect((await req('POST', '/api/admin/metadata/' + original.id + '/refresh', { part: 'logo' }, token)).json()).toMatchObject({ changed: true });
    expect((await req('PATCH', '/api/me/preferences', { savedShelves: [] }, token)).statusCode).toBe(200);
    expect(rescanned.logo).toBe('/api/playback/' + original.id + '/art/logo');
    expect(await sharp((await req('GET', rescanned.logo!, undefined, token)).rawPayload).metadata()).toMatchObject({ format: 'png', hasAlpha: true });
    const artwork = '/api/media/' + original.id + '/artwork/logo';
    expect((await req('GET', artwork + '/options', undefined, '')).statusCode).toBe(401);
    const choices = (await req('GET', artwork + '/options', undefined, token)).json();
    expect(choices.items).toMatchObject([{ name: 'clearlogo.png', source: 'folder' }]);
    expect((await req('GET', choices.items[0].preview, undefined, token)).headers['content-type']).toMatch(/image\/webp/);
    expect((await req('PUT', artwork, { choice: choices.items[0].id }, token)).statusCode).toBe(204);
    expect((await req('GET', '/api/media/' + original.id, undefined, token)).json()).toMatchObject({ artSelections: { logo: 'folder' } });
    const own = await sharp({ create: { width: 96, height: 48, channels: 4, background: '#deafaa55' } }).png().toBuffer();
    expect((await req('PUT', artwork, { image: own.toString('base64') }, token)).statusCode).toBe(204);
    expect((await req('PATCH', '/api/media/' + original.id, { reset: true }, token)).statusCode).toBe(200);
    await waitForScan(libraryId, 'incremental', token);
    const custom = (await req('GET', '/api/media/' + original.id, undefined, token)).json<Detail>();
    expect(custom.artSelections).toMatchObject({ logo: 'upload' });
    const archive = await req('POST', '/api/admin/backups', undefined, token);
    expect(archive.statusCode, archive.body).toBe(201);
    const download = await req('GET', '/api/admin/backups/' + archive.json().name, undefined, token);
    expect(download.statusCode).toBe(200);
    const contents = spawnSync('tar', ['-tzf', '-'], { input: download.rawPayload, encoding: 'utf8' });
    expect(contents.stdout).toMatch(/custom-artwork\/[a-f0-9-]+\.webp/);
    const restoredDatabase = join(temp, 'archived.db');
    await writeFile(restoredDatabase, spawnSync('tar', ['-xOzf', '-', 'novastream.db'], { input: download.rawPayload }).stdout);
    const backup = new DatabaseSync(restoredDatabase, { readOnly: true });
    try {
      expect(backup.prepare('SELECT count(*) AS n FROM Session').get()?.n).toBe(0);
      expect(backup.prepare('SELECT position FROM Activity WHERE "mediaId"=?').get(episode.id)?.position).toBe(17);
    } finally { backup.close(); }
    expect(await sharp((await req('GET', custom.logo!, undefined, token)).rawPayload).metadata()).toMatchObject({ width: 96, hasAlpha: true });
    expect((await req('DELETE', artwork, undefined, token)).statusCode).toBe(204);
    const restored = (await req('GET', '/api/media/' + original.id, undefined, token)).json<Detail>();
    expect(await sharp((await req('GET', restored.logo!, undefined, token)).rawPayload).metadata()).toMatchObject({ width: 240 });
    expect(rescanned.children).toHaveLength(2);
    expect(rescanned.children).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: film.id, season: 0 }),
      expect.objectContaining({ id: episode.id, activity: expect.objectContaining({ position: 17 }) })
    ]));
  } finally { await db.$disconnect(); }
});

it('aísla las preferencias y protege los cambios de contraseña', async () => {
  const required = (await req('GET', '/api/setup')).json().required;
  const login = required ? await req('POST', '/api/setup', { ...credentials, name: 'Administradora' }, '')
    : await req('POST', '/api/auth/login', credentials, '');
  const admin = authToken(login);
  const original = 'pruebas-perfil-novastream';
  const replacement = 'perfil-cambio-seguro';
  const username = 'cuenta-perfil';
  expect((await req('POST', '/api/users', { name: 'Perfil', username, password: original, role: 'guest', active: true, libraries: [] }, admin)).statusCode).toBe(201);
  const first = authToken(await req('POST', '/api/auth/login', { username, password: original }, ''));
  const second = authToken(await req('POST', '/api/auth/login', { username, password: original }, ''));
  expect((await req('GET', '/api/admin/dashboard', undefined, first)).statusCode).toBe(403);
  expect((await req('GET', '/api/admin/storage/cache', undefined, first)).statusCode).toBe(403);
  expect((await req('GET', '/api/admin/dashboard', undefined, admin)).json()).toMatchObject({ name: 'UmbraStream', version: '0.6.0' });
  expect((await req('PATCH', '/api/me/preferences', { theme: 'blue', density: 'compact', pageSize: 48 }, first)).statusCode).toBe(200);
  expect((await req('PATCH', '/api/me/preferences', { subtitleLanguage: 'ja', subtitleMode: 'preferred' }, first)).statusCode).toBe(200);
  expect((await req('GET', '/api/me/preferences', undefined, second)).json().options)
    .toMatchObject({ theme: 'blue', density: 'compact', pageSize: 48, subtitleLanguage: 'ja' });
  expect((await req('GET', '/api/me/preferences', undefined, admin)).json().options)
    .toMatchObject({ theme: 'oled', density: 'normal', pageSize: 24, subtitleLanguage: 'auto' });
  expect((await req('PATCH', '/api/me/preferences', { role: 'admin' }, first)).statusCode).toBe(400);
  expect((await req('PATCH', '/api/me/profile', { name: 'Nombre visible' }, first)).json()).toMatchObject({ name: 'Nombre visible', username, role: 'guest' });

  const image = await sharp({ create: { width: 20, height: 20, channels: 3, background: 'green' } }).png().toBuffer();
  const avatar = (await req('PUT', '/api/me/avatar', { image: image.toString('base64') }, first)).json().avatar;
  expect(avatar).toMatch(/^data:image\/webp;base64,/);
  expect((await req('GET', '/api/me/preferences', undefined, second)).json().avatar).toBe(avatar);
  expect((await req('DELETE', '/api/me/avatar', undefined, first)).statusCode).toBe(204);
  expect((await req('GET', '/api/me/preferences', undefined, second)).json().avatar).toBeNull();

  expect((await req('PUT', '/api/auth/password', { current: 'incorrecta', next: replacement }, first)).statusCode).toBe(400);
  expect((await req('GET', '/api/auth/me', undefined, second)).statusCode).toBe(200);
  expect((await req('PUT', '/api/auth/password', { current: original, next: replacement }, first)).statusCode).toBe(204);
  expect((await req('GET', '/api/auth/me', undefined, first)).statusCode).toBe(200);
  expect((await req('GET', '/api/auth/me', undefined, second)).statusCode).toBe(401);
  expect((await req('POST', '/api/auth/login', { username, password: replacement }, '')).statusCode).toBe(200);
});

it('revisa actividad de Jellyfin y conserva el catálogo al mover una serie y su raíz', async () => {
  const origin = join(root, 'traslado-origen');
  const receiver = join(root, 'traslado-destino');
  const folder = join(origin, 'Serie de traslado');
  const destination = join(receiver, 'Serie de traslado renombrada');
  await mkdir(folder, { recursive: true });
  await mkdir(destination, { recursive: true });
  await writeFile(join(folder, 'tvshow.nfo'), '<tvshow><title>Serie de traslado</title><year>2024</year><uniqueid type="tvdb">98122</uniqueid></tvshow>');
  const poster = await sharp({ create: { width: 30, height: 45, background: 'green', channels: 3 } }).jpeg().toBuffer();
  await writeFile(join(folder, 'poster.jpg'), poster);
  for (const [file, name, season, episode] of [
    ['S01E01-E02.mp4', 'Primera parte', 1, 1], ['S01E04.mp4', 'Cuarta parte', 1, 4],
    ['S01E08.mp4', 'Otro cuarto episodio', 1, 4], ['S00E01.mp4', 'El especial', 0, 1]
  ] as const) {
    await copyFile(join(temp, 'fixture.mp4'), join(folder, file));
    await writeFile(join(folder, file.replace('.mp4', '.nfo')),
      '<episodedetails><title>' + name + '</title><season>' + season + '</season><episode>' + episode + '</episode></episodedetails>');
  }
  const created = await req('POST', '/api/libraries', { name: 'Traslados', kind: 'show', roots: [origin, receiver], externalMetadata: false });
  expect(created.statusCode, created.body).toBe(201);
  const library = created.json<Library>();
  await waitForScan(library.id);
  const shows = (await req('GET', '/api/media?library=' + library.id)).json();
  expect(shows.items).toHaveLength(1);
  const endpoint = '/api/media/' + shows.items[0].id;
  const detail = (await req('GET', endpoint)).json<Detail>();
  const first = detail.children.find(row => row.episode === 1 && row.season === 1)!;
  const fourth = detail.children.find(row => row.title === 'Cuarta parte')!;
  const duplicated = detail.children.find(row => row.title === 'Otro cuarto episodio')!;
  const sourceVersion = (await req('GET', '/api/playback/' + first.id)).json().fileId;
  const review = '/api/admin/episodes/' + detail.id;
  expect((await req('GET', review, undefined, '')).statusCode).toBe(401);
  const seriesReport = (await req('GET', review + '?season=1')).json<EpisodeReview>();
  expect(seriesReport.gaps).toEqual([{ first: 3, last: 3 }]);
  expect(seriesReport.issues.map(row => row.kind)).toEqual(expect.arrayContaining(['combined', 'file', 'duplicate']));
  expect((await req('GET', review + '?season=0')).json<EpisodeReview>().gaps).toEqual([]);
  expect((await req('GET', review + '?season=1&reference=tmdb')).json()).toMatchObject({ source: 'local', available: { tmdb: false } });

  const db = new PrismaClient({ datasourceUrl: 'file:' + join(temp, 'test.db') });
  await db.library.update({ where: { id: library.id }, data: { externalMetadata: true } });
  const guide = vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
    const url = new URL(String(input));
    if (url.pathname === '/lookup/shows') return Response.json({ id: 957 });
    expect(url.href).toBe('https://api.tvmaze.com/shows/957/episodes?specials=1');
    return Response.json([{ season: 1, number: 1, name: 'Primera parte', airdate: '2024-01-01' },
      { season: 1, number: 2, name: 'Parte dos', airdate: '2024-01-02' },
      { season: 1, number: 3, name: 'El especial', airdate: '2024-01-03' },
      { season: 1, number: 4, name: 'Cuarta parte', airdate: '2024-01-04' },
      { season: 1, number: 5, name: 'Aún sin emitir', airdate: '2099-01-05' }]);
  });
  try {
    const report = (await req('GET', review + '?season=1&reference=tvmaze')).json<EpisodeReview>();
    expect(report).toMatchObject({ source: 'tvmaze', expected: 4, missingTotal: 1, missing: [{ number: 3, title: 'El especial' }] });
    expect((await req('GET', review + '?season=0&reference=tvmaze')).json<EpisodeReview>().issues).toMatchObject([{ kind: 'reference', title: 'El especial' }]);
  } finally {
    guide.mockRestore();
    await db.library.update({ where: { id: library.id }, data: { externalMetadata: false } });
    await db.$disconnect();
  }

  await req('PUT', '/api/me/progress/' + first.id, { position: 1.25, duration: 2 });
  const options = (await req('GET', endpoint + '/artwork/poster/options')).json();
  const localPoster = options.items.find((image: { source: string }) => image.source === 'folder').id;
  expect((await req('PUT', endpoint + '/artwork/poster', { choice: localPoster })).statusCode).toBe(204);
  const account = (await req('GET', '/api/auth/me')).json<User>();
  const local = { url: 'http://localhost:8096', username: 'origen', password: 'fixture', target: account.id };
  const result = '/api/admin/jellyfin';
  expect((await req('POST', result + '/preview', { ...local, url: 'http://192.168.8.184:8096' })).statusCode).toBe(400);
  const ids = Array.from({ length: 6 }, (_, index) => String(index + 1).repeat(32));
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    expect(url.origin).toBe('http://127.0.0.1:8096');
    expect(init?.redirect).toBe('error');
    if (url.pathname === '/Users/AuthenticateByName') {
      expect(JSON.parse(String(init?.body))).toEqual({ Username: 'origen', Pw: 'fixture' });
      return Response.json({ AccessToken: 'fixture-token', User: { Id: ids[0], Name: 'Cuenta de origen' } });
    }
    expect(new Headers(init?.headers).get('Authorization')).toContain('Token="fixture-token"');
    if (url.pathname === '/Sessions/Logout') return new Response(null, { status: 204 });
    expect(url.pathname).toBe('/Items');
    expect(url.searchParams.get('userId')).toBe(ids[0]);
    return Response.json({ Items: [
      { Id: ids[1], Type: 'Series', Name: detail.title, ProductionYear: 2024, ProviderIds: { Tvdb: '98122' }, UserData: { IsFavorite: true } },
      { Id: ids[2], Type: 'Episode', Name: first.title, SeriesId: ids[1], ParentIndexNumber: 1, IndexNumber: 1,
        UserData: { PlaybackPositionTicks: 5_000_000, LastPlayedDate: '2024-01-01' } },
      { Id: ids[3], Type: 'Episode', Name: fourth.title, SeriesId: ids[1], ParentIndexNumber: 1, IndexNumber: 4,
        UserData: { PlaybackPositionTicks: 7_000_000, LastPlayedDate: '2024-01-01' } },
      { Id: ids[4], Type: 'Episode', Name: 'Cuarta parte en otra edición', SeriesId: ids[1], ParentIndexNumber: 1, IndexNumber: 4,
        UserData: { Played: true, LastPlayedDate: '2024-01-01' } },
      { Id: ids[5], Type: 'Movie', Name: 'Título del que no hay archivo', UserData: { Played: true } }
    ], TotalRecordCount: 5 });
  });
  try {
    const found = await req('POST', result + '/preview', local);
    expect(found.statusCode, found.body).toBe(200);
    const reviewed = found.json<JellyfinReview & { id: string }>();
    expect(reviewed.counts).toEqual({ matched: 3, ambiguous: 1, missing: 1 });
    expect((await req('GET', '/api/media/' + fourth.id)).json().activity).toBe(null);
    const applied = await req('POST', result + '/' + reviewed.id + '/apply', { choices: { [ids[4]]: duplicated.id } });
    expect(applied.json()).toEqual({ updated: 3, unchanged: 1, skipped: 1 });
    expect((await req('GET', endpoint)).json().activity.favorite).toBe(true);
    expect((await req('GET', '/api/media/' + first.id)).json().activity.position).toBe(1.25);
    expect((await req('GET', '/api/media/' + fourth.id)).json().activity.position).toBe(0.7);
    expect((await req('GET', '/api/media/' + duplicated.id)).json().activity.watched).toBe(true);
  } finally { fetch.mockRestore(); }

  const rootId = library.roots!.find(row => row.path === origin)!.id;
  const relocation = '/api/libraries/' + library.id + '/relocation';
  expect((await req('PUT', relocation + '/pause', { paused: true })).statusCode).toBe(200);
  expect((await req('POST', '/api/libraries/' + library.id + '/scan', { mode: 'incremental' })).statusCode).toBe(409);
  const draft = { rootId, folder: 'Serie de traslado', destination };
  const missing = (await req('POST', relocation + '/preview', draft)).json<RelocationPreview>();
  expect(missing.issues).toBe(4);
  expect((await req('POST', relocation, { ...draft, revision: missing.revision })).statusCode).toBe(409);
  await rm(destination, { recursive: true });
  await rename(folder, destination);
  const prepared = await req('POST', relocation + '/preview', draft);
  expect(prepared.statusCode, prepared.body).toBe(200);
  expect(prepared.json()).toMatchObject({ files: 4, titles: 5, issues: 0 });
  const applied = await req('POST', relocation, { ...draft, revision: prepared.json().revision });
  expect(applied.statusCode, applied.body).toBe(202);
  expect((await req('GET', relocation + '/pause')).json()).toEqual({ until: null });
  await waitForScan(library.id);
  const afterMove = (await req('GET', endpoint)).json<Detail>();
  expect(afterMove.children.map(child => child.id).sort()).toEqual(detail.children.map(child => child.id).sort());
  expect(afterMove.activity?.favorite).toBe(true);
  expect(afterMove.artSelections?.poster).toBe('folder');
  const playback = (await req('GET', '/api/playback/' + first.id)).json();
  expect(playback.fileId).toBe(sourceVersion);
  expect((await req('GET', playback.direct, undefined, session, { range: 'bytes=0-10' })).statusCode).toBe(206);
  expect((await req('GET', '/api/media/' + first.id)).json().activity.position).toBe(1.25);

  const finalRoot = join(root, 'traslado-final');
  await rename(receiver, finalRoot);
  const next = { rootId: library.roots!.find(row => row.path === receiver)!.id, destination: finalRoot };
  const verified = await req('POST', relocation + '/preview', next);
  expect(verified.json()).toMatchObject({ files: 4, issues: 0, destination: finalRoot });
  expect((await req('POST', relocation, { ...next, revision: verified.json().revision })).statusCode).toBe(202);
  await waitForScan(library.id);
  expect((await req('GET', endpoint)).json<Detail>().children.map(child => child.id).sort()).toEqual(detail.children.map(child => child.id).sort());
  expect((await req('GET', playback.direct, undefined, session, { range: 'bytes=0-10' })).statusCode).toBe(206);
}, 35000);

it('recupera el destacado del Inicio y pagina hasta mil títulos sin perder el resto', async () => {
  const account = (await req('GET', '/api/auth/me')).json<User>();
  const db = new PrismaClient({ datasourceUrl: 'file:' + join(temp, 'test.db') });
  const library = await db.library.create({ data: { name: 'Prueba de paginación', kind: 'movie', externalMetadata: false } });
  const key = 'profile:' + account.id;
  const before = await db.setting.findUnique({ where: { key } });
  try {
    const value = JSON.stringify({ homeLayoutVersion: 2, featured: false, density: 'compact',
      homeSections: ['libraries', 'resume', 'listening', 'nextUp', 'recent'] });
    await db.setting.upsert({ where: { key }, update: { value }, create: { key, value } });
    expect((await req('GET', '/api/me/preferences')).json().options).toMatchObject({ featured: true, density: 'compact' });
    expect((await req('PATCH', '/api/me/preferences', { featured: false, pageSize: 1 })).statusCode).toBe(200);
    expect((await req('GET', '/api/me/preferences')).json().options).toMatchObject({ featured: false, pageSize: 1 });
    expect((await req('PATCH', '/api/me/preferences', { pageSize: 1001 })).statusCode).toBe(400);
    expect((await req('PATCH', '/api/me/preferences', { pageSize: 731 })).json().pageSize).toBe(731);
    expect((await req('PATCH', '/api/me/preferences', { pageSize: 1000, featured: true })).json().pageSize).toBe(1000);

    const size = 1001;
    await db.media.createMany({ data: Array.from({ length: size }, (_, index) => ({
      libraryId: library.id, identity: 'pagina:' + index, kind: 'movie', title: 'Paginación de prueba ' + String(index).padStart(4, '0'), details: {}
    })) });
    const items = await db.media.findMany({ where: { libraryId: library.id }, select: { id: true } });
    await db.activity.createMany({ data: items.map(item => ({ mediaId: item.id, userId: account.id, watchlist: true })) });

    const recommended = (await req('GET', '/api/home')).json<HomeData>().recommended;
    expect(recommended[0]?.libraryId).toBe(library.id);
    expect((await req('PUT', '/api/me/home/dismiss/' + recommended[0].id)).statusCode).toBe(204);
    const home = (await req('GET', '/api/home')).json<HomeData>();
    expect([...home.recommended, ...home.recent].some(item => item.id === recommended[0].id)).toBe(false);
    const catalog = '/api/media?library=' + library.id + '&limit=1000&sort=title';
    const page = await req('GET', catalog);
    expect(page.statusCode, page.body.slice(0, 300)).toBe(200);
    expect(page.json().items).toHaveLength(1000);
    expect((await req('GET', catalog + '&offset=1000')).json().items).toHaveLength(1);
    const search = await req('GET', catalog + '&q=Paginaci%C3%B3n');
    expect(search.statusCode, search.body.slice(0, 300)).toBe(200);
    expect(search.json().items).toHaveLength(1000);
    const saved = await req('GET', '/api/me/watchlist?limit=1000');
    expect(saved.statusCode, saved.body.slice(0, 300)).toBe(200);
    expect(saved.json().items).toHaveLength(1000);
  } finally {
    await db.library.delete({ where: { id: library.id } });
    if (before) await db.setting.update({ where: { key }, data: { value: before.value } });
    else await db.setting.deleteMany({ where: { key } });
    await db.$disconnect();
  }
}, 20000);

it('explora solo las raíces permitidas y aplica los ajustes de cada biblioteca', async () => {
  expect((await req('GET', '/api/admin/folders', undefined, '')).statusCode).toBe(401);
  const start = await req('GET', '/api/admin/folders');
  expect(start.json().entries).toEqual([{ name: root, path: root }]);
  expect((await req('GET', '/api/admin/folders?path=' + encodeURIComponent(temp))).statusCode).toBe(400);
  const folder = join(root, 'AJUSTES de biblioteca');
  const series = join(folder, 'Serie de opciones');
  await mkdir(series, { recursive: true });
  await copyFile(join(temp, 'fixture.mp4'), join(series, 'Serie.S01E01-Prueba de opciones.mp4'));
  await writeFile(join(series, 'tvshow.nfo'), '<tvshow><title>Leído del NFO</title></tvshow>');
  await symlink(temp, join(folder, 'enlace-directorio'));
  const listing = await req('GET', '/api/admin/folders?path=' + encodeURIComponent(folder));
  expect(listing.json()).toMatchObject({ path: folder, selectable: true, parent: root, entries: [{ name: 'Serie de opciones', path: series }] });
  expect((await req('GET','/api/admin/folders?path=' + encodeURIComponent(join(folder,'enlace-directorio')))).statusCode).toBe(400);

  const created = await req('POST', '/api/libraries', { name: 'Opciones de escaneo', kind: 'show', language: 'ja-JP', roots: [folder],
    externalMetadata: false, options: { readNfo: false, specialsName: 'Extras de anime', interval: 0, episodeImageSources: [] } });
  expect(created.statusCode).toBe(201);
  const library = created.json<Library>();
  try {
    await waitForScan(library.id);
    const scanned = (await req('GET', '/api/media?library=' + library.id)).json().items;
    expect(scanned).toMatchObject([{ title: 'Serie de opciones', kind: 'show' }]);
    expect((await req('GET', '/api/media/' + scanned[0].id)).json().specialsName).toBe('Extras de anime');
    const changed = await req('PATCH','/api/libraries/' + library.id, { options: { readNfo: true, watch: true } });
    expect(changed.statusCode).toBe(200);
    expect(changed.json()).toMatchObject({ language: 'ja-JP', externalMetadata: false,
      options: { readNfo: true, specialsName: 'Extras de anime', interval: 0, episodeImageSources: [] } });
    await waitForScan(library.id);
    expect((await req('GET', '/api/media?library=' + library.id)).json().items).toMatchObject([{ title: 'Leído del NFO' }]);
    if (process.env.NOVA_TEST_FS_WATCH === '1') {
      await new Promise(resolve => setTimeout(resolve, 250));
      await writeFile(join(series, 'tvshow.nfo'), '<tvshow><title>Detectado por vigilancia</title></tvshow>');
      await expect.poll(async () => (await req('GET', '/api/media?library=' + library.id)).json().items[0]?.title,
        { timeout: 11000, interval: 250 }).toBe('Detectado por vigilancia');
      await waitForScan(library.id);
    }
  } finally {
    await req('DELETE','/api/libraries/' + library.id);
  }
});

it('conserva solo las copias más recientes y las replica en la carpeta elegida', async () => {
  const external = join(temp, 'copias-externas');
  await mkdir(external);
  const defaults = (await req('GET', '/api/admin/backups/settings')).json();
  expect(defaults).toMatchObject({ auto: true, keep: 7, folder: '' });
  expect((await req('PATCH', '/api/admin/backups/settings', { folder: 'relativa' })).statusCode).toBe(400);
  expect((await req('PATCH', '/api/admin/backups/settings', { folder: join(temp, 'no-existe') })).statusCode).toBe(400);
  expect((await req('PATCH', '/api/admin/backups/settings', { keep: 1, folder: external })).json()).toMatchObject({ keep: 1, folder: external });
  for (let index = 0; index < 2; index++) {
    expect((await req('POST', '/api/admin/backups')).statusCode).toBe(201);
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  const listed = (await req('GET', '/api/admin/backups')).json<{ name: string }[]>();
  expect(listed).toHaveLength(1);
  const { readdir } = await import('node:fs/promises');
  expect((await readdir(external)).sort()).toEqual(listed.map(item => item.name).sort());
  await req('PATCH', '/api/admin/backups/settings', { keep: 7, folder: '' });
});
