import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const project = fileURLToPath(new URL('../', import.meta.url));
const data = resolve(project, 'data');
mkdirSync(data, { recursive: true });
// Borra las bases de pruebas que dejaron ejecuciones anteriores. e2e-media guarda los vídeos de prueba y se reutiliza.
for (const entry of readdirSync(data)) if (/^e2e-[A-Za-z0-9]{6}$/.test(entry)) rmSync(resolve(data, entry), { recursive: true, force: true });
const test = mkdtempSync(resolve(data, 'e2e-'));
const fixture = resolve(data, 'e2e-media');
const media = process.env.NOVA_E2E_MEDIA || fixture;
const env = {
  ...process.env, HOST: '127.0.0.1', PORT: '4338', DATABASE_URL: 'file:' + resolve(test, 'test.db'),
  DATA_DIR: resolve(test, 'internal'), MEDIA_ROOTS: media, SCAN_INTERVAL_MINUTES: '0',
  SESSION_SECRET: 'secreto-aislado-e2e-para-pruebas-locales', SECURE_COOKIES: 'false',
  SETUP_TOKEN: '', PUBLIC_ORIGIN: '', TMDB_TOKEN: '', MUSICBRAINZ_CONTACT: ''
};
if (!process.env.NOVA_E2E_MEDIA) {
  const episode = resolve(fixture, 'Órbita de prueba', 'Season 1', 'S01E01-Primer episodio.mkv');
  if (!existsSync(episode)) {
    mkdirSync(dirname(episode), { recursive: true });
    for (const [video, title, number] of [[episode, 'Primer episodio', 1],
      [resolve(dirname(episode), 'S01E02-Segundo episodio.mkv'), 'Segundo episodio', 2]]) {
      execFileSync(env.FFMPEG_PATH || 'ffmpeg', ['-nostdin', '-v','error','-f','lavfi','-i','testsrc2=s=640x360:r=16',
        '-f','lavfi','-i','sine=frequency=300','-t','22','-c:v','mpeg4','-q:v','5','-threads','2','-pix_fmt','yuv420p',
        '-c:a','aac',String(video)], { stdio: 'inherit' });
      writeFileSync(String(video).replace(/\.mkv$/i, '.nfo'), '<episodedetails><title>' + title + '</title><season>1</season><episode>' + number + '</episode></episodedetails>');
    }
    writeFileSync(resolve(dirname(dirname(episode)), 'tvshow.nfo'), '<tvshow><title>Órbita de prueba</title><year>2026</year><genre>Ciencia ficción</genre><plot>Material audiovisual de prueba.</plot></tvshow>');
    writeFileSync(episode.replace(/\.mkv$/i, '.es.srt'), '1\n00:00:01,000 --> 00:00:04,000\nPrueba de subtítulos\n');
  }
}
execFileSync(process.execPath, ['scripts/prisma.mjs','migrate','deploy'], { cwd: project, env, stdio: 'inherit' });
const { createApp } = await import('../apps/server/dist/app.js');
const { loadConfig } = await import('../apps/server/dist/config.js');
const app = await createApp(loadConfig(env), { logger: false });
for (const name of ['SIGTERM', 'SIGINT']) process.once(name, async () => {
  await app.close();
  rmSync(test, { recursive: true, force: true });
  process.exit(0);
});
await app.listen({ host: env.HOST, port: Number(env.PORT) });
