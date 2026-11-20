import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

if (!process.argv[2]) throw new Error('Indica el directorio de preparación.');
const stage = resolve(process.argv[2]);
const root = fileURLToPath(new URL('../', import.meta.url));
const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const server = ['@fastify/cookie', '@fastify/rate-limit', '@fastify/static', '@prisma/client', 'bcryptjs', 'dotenv', 'exifr', 'fastify', 'saxes', 'sharp', 'zod'];
for (const target of ['mac-arm64', 'mac-x64', 'win-x64']) {
  const directory = join(stage, 'deps-' + target);
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, 'package.json'), JSON.stringify({ name: pkg.name, version: pkg.version, private: true,
    dependencies: Object.fromEntries(server.map(name => [name, pkg.dependencies[name]])) }, null, 2) + '\n');
  await copyFile(join(root, 'package-lock.json'), join(directory, 'package-lock.json'));
}
