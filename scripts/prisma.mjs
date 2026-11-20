import { spawnSync } from 'node:child_process';
import { closeSync, mkdirSync, openSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from 'dotenv';

const root = fileURLToPath(new URL('../', import.meta.url));
config({ path: resolve(root, '.env'), quiet: true });
const url = process.env.DATABASE_URL || 'file:./data/novastream.db';
if (!url.startsWith('file:')) throw new Error('Esta configuración usa SQLite.');
const [file, query] = url.slice(5).split('?');
const database = resolve(root, file);
mkdirSync(dirname(database), { recursive: true });
const args = process.argv.slice(2);
if (args[0] === 'migrate') closeSync(openSync(database, 'a'));
const result = spawnSync(process.execPath, [
  resolve(root, 'node_modules/prisma/build/index.js'),
  ...args, '--schema', resolve(root, 'apps/server/prisma/schema.prisma')
], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, DATABASE_URL: `file:${database}${query ? '?' + query : ''}`,
    CHECKPOINT_DISABLE: '1', XDG_CACHE_HOME: resolve(root, '.cache') }
});
process.exit(result.status ?? 1);
