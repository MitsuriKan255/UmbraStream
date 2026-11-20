import { access } from 'node:fs/promises';
import { loadConfig, projectRoot } from '../apps/server/dist/config.js';
import { join } from 'node:path';

try {
  const config = loadConfig();
  await access(join(projectRoot, 'apps/web/dist/index.html'));
  const host = config.HOST === '0.0.0.0' ? '127.0.0.1' : config.HOST === '::' ? '::1' : config.HOST;
  const authority = host.includes(':') ? '[' + host + ']' : host;
  const url = new URL('http://' + authority + ':' + config.PORT + '/');
  process.stdout.write(JSON.stringify({ url: url.href }));
} catch {
  console.error('Comprueba el archivo .env y ejecuta npm run build antes de abrir la app.');
  process.exitCode = 1;
}
