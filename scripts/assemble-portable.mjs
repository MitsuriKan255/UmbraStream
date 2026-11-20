import { chmod, cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const source = fileURLToPath(new URL('../', import.meta.url));
const stage = resolve(process.argv[2] ?? '.');
if (stage === resolve(source)) throw new Error('Indica una carpeta de preparación separada.');
const downloads = join(stage, 'download');
const packageData = JSON.parse(await readFile(join(source, 'package.json'), 'utf8'));
const nodeVersion = 'v26.13.1';

async function copy(from, to) {
  await mkdir(dirname(to), { recursive: true });
  await cp(from, to, { recursive: true, force: true,
    filter: name => !name.endsWith('.map') && !['.bin', '.DS_Store', '.package-lock.json'].includes(basename(name)) });
}
async function assemble(platform, destination, dependencies) {
  const from = name => join(source, name);
  const to = name => join(destination, name);
  await mkdir(destination, { recursive: true });
  for (const path of ['apps/server/dist', 'apps/server/prisma/migrations', 'apps/web/dist', 'scripts/portable.mjs', 'scripts/update.mjs', 'scripts/ffmpeg-dist.json']) {
    await copy(from(path), to(path));
  }
  await writeFile(to('package.json'), JSON.stringify({ name: packageData.name, version: packageData.version, type: 'module', private: true }, null, 2) + '\n');
  await copy(from('LICENSE'), to('licenses/NovaStream.txt'));
  await copy(join(stage, dependencies, 'node_modules'), to('node_modules'));
  await rm(to('node_modules/.prisma/client'), { recursive: true, force: true });
  await copy(from('node_modules/.prisma/client'), to('node_modules/.prisma/client'));
  if (platform === 'mac') {
    for (const suffix of ['sharp-darwin-x64', 'sharp-libvips-darwin-x64']) {
      await copy(join(stage, 'deps-mac-x64', 'node_modules', '@img', suffix), to('node_modules/@img/' + suffix));
    }
    await copy(join(downloads, 'libquery_engine.dylib.node'), to('node_modules/.prisma/client/libquery_engine-darwin.dylib.node'));
    for (const arch of ['arm64', 'x64']) {
      const distribution = join(downloads, 'node-' + nodeVersion + '-darwin-' + arch);
      await copy(join(distribution, 'bin', 'node'), to('bin/node-' + arch));
      await chmod(to('bin/node-' + arch), 0o755);
      await copy(join(distribution, 'LICENSE'), to('licenses/Node.js.txt'));
    }
  } else {
    await copy(join(downloads, 'query_engine.dll.node'), to('node_modules/.prisma/client/query_engine-windows.dll.node'));
    await rm(to('node_modules/.prisma/client/libquery_engine-darwin-arm64.dylib.node'), { force: true });
    const distribution = join(downloads, 'node-' + nodeVersion + '-win-x64');
    await copy(join(distribution, 'node.exe'), to('bin/node.exe'));
    await copy(join(distribution, 'LICENSE'), to('licenses/Node.js.txt'));
    await copy(join(downloads, 'dotnet', 'LICENSE.txt'), to('licenses/.NET.txt'));
    await copy(join(downloads, 'dotnet', 'ThirdPartyNotices.txt'), to('licenses/.NET-ThirdPartyNotices.txt'));
  }
  const attribution = platform === 'mac'
    ? 'FFmpeg 8.1.3-2 se obtiene de https://repo.jellyfin.org/files/ffmpeg/macos/8.x/8.1.3-2/.\nFuentes: https://github.com/jellyfin/jellyfin-ffmpeg/tree/v8.1.3-2\n'
    : 'FFmpeg 9.1 se obtiene de https://github.com/GyanD/codexffmpeg/releases/tag/9.1.\nFuentes de FFmpeg: https://github.com/FFmpeg/FFmpeg/commit/74e4393595\n';
  await writeFile(to('licenses/FFmpeg.txt'), attribution + 'Los ejecutables de FFmpeg y FFprobe se descargan por separado en el primer arranque si no están instalados. NovaStream los ejecuta como programas externos.\n');
}

await Promise.all([
  assemble('mac', join(stage, 'mac-runtime'), 'deps-mac-arm64'),
  assemble('windows', join(stage, 'windows', 'runtime'), 'deps-win-x64')
]);
