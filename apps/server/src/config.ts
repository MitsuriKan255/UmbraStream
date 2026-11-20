import { config as dotenv } from 'dotenv';
import { isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

export const projectRoot = fileURLToPath(new URL('../../../', import.meta.url));
const schema = z.object({
  HOST: z.string().default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4328),
  DATABASE_URL: z.string().startsWith('file:').default('file:./data/novastream.db'),
  DATA_DIR: z.string().default('./data'),
  SESSION_SECRET: z.string().min(32),
  SECURE_COOKIES: z.enum(['true', 'false']).default('false').transform(value => value === 'true'),
  SETUP_TOKEN: z.string().default(''),
  PUBLIC_ORIGIN: z.string().default('').refine(value => {
    if (!value) return true;
    try {
      const url = new URL(value);
      return ['http:', 'https:'].includes(url.protocol) && url.origin === value;
    } catch { return false; }
  }, 'Usa un origen HTTP(S) sin ruta ni barra final'),
  MEDIA_ROOTS: z.string().default('').transform(value => value.split(',').map(p => p.trim()).filter(Boolean))
    .refine(paths => paths.every(path => isAbsolute(path)), 'Usa rutas absolutas separadas por comas'),
  FFMPEG_PATH: z.string().default('ffmpeg'),
  FFPROBE_PATH: z.string().default('ffprobe'),
  TMDB_TOKEN: z.string().default(''),
  FANART_PROJECT_KEY: z.string().default(''),
  FANART_PERSONAL_KEY: z.string().default(''),
  MUSICBRAINZ_CONTACT: z.string().default(''),
  SCAN_INTERVAL_MINUTES: z.coerce.number().int().min(0).max(10080).default(60),
  TRANSCODE_CONCURRENCY: z.coerce.number().int().min(1).max(4).default(1),
  TRANSCODE_ACCELERATION: z.enum(['auto','videotoolbox','qsv','amf','software']).default('auto'),
  TRANSCODE_MAX_RESOLUTION: z.coerce.number().pipe(z.union([z.literal(480),z.literal(720),z.literal(1080),z.literal(1440),z.literal(2160)])).default(2160),
  TRANSCODE_MAX_BITRATE: z.coerce.number().min(1).max(80).default(30),
  TRANSCODE_CACHE_GB: z.coerce.number().min(1).max(500).default(15)
});

export type Config = z.output<typeof schema>;

export function loadConfig(input?: NodeJS.ProcessEnv) {
  if (!input) dotenv({ path: resolve(projectRoot, '.env'), quiet: true });
  const env = schema.safeParse(input ?? process.env);
  if (!env.success) {
    throw new Error('Configuración inválida. Revisa .env: ' + env.error.issues
      .map(issue => issue.path.join('.')).join(', '));
  }
  const result = env.data;
  const [file, query] = result.DATABASE_URL.slice(5).split('?');
  const database = resolve(projectRoot, file);
  result.DATABASE_URL = `file:${process.platform === 'win32' ? database.replaceAll('\\', '/') : database}${query ? '?' + query : ''}`;
  result.DATA_DIR = resolve(projectRoot, result.DATA_DIR);
  return result;
}
