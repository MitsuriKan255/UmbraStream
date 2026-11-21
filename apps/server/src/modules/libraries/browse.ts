import { homedir } from 'node:os';
import { opendir, realpath, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { admin, HttpError, type Context } from '../../context.js';
import { checkedRoot, contains } from './files.js';

function locations() {
  if (process.platform === 'win32') {
    return [{ name: 'Carpeta personal', path: homedir() },
      ...Array.from({ length: 26 }, (_, index) => {
        const drive = String.fromCharCode(65 + index) + ':';
        return { name: 'Unidad ' + drive, path: drive + '\\' };
      })];
  }
  const volumes = process.platform === 'darwin' ? ['/Volumes'] : ['/mnt', '/media', '/srv'];
  return [{ name: 'Carpeta personal', path: homedir() }, { name: 'Carpeta de UmbraStream', path: process.cwd() },
    ...volumes.map(path => ({ name: path, path })), { name: 'Sistema de archivos', path: '/' }];
}

async function openDirectory(path: string) {
  return realpath(path).then(async canonical => (await stat(canonical)).isDirectory() ? canonical : null).catch(() => null);
}

export function folderBrowseRoutes(app: FastifyInstance, ctx: Context) {
  app.get('/api/admin/folders', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async request => {
    admin(request);
    const { path, filter } = z.object({
      path: z.string().trim().min(1).max(4096).optional(), filter: z.string().trim().max(120).default('')
    }).strict().parse(request.query);
    const limits = ctx.config.MEDIA_ROOTS;
    const allowed = (await Promise.all(limits.map(openDirectory))).filter((root): root is string => Boolean(root));
    const data = await realpath(ctx.config.DATA_DIR).catch(() => resolve(ctx.config.DATA_DIR));
    const canBrowse = (path: string) => !contains(data, path) && (!limits.length || allowed.some(root => contains(root, path)));
    if (!path) {
      const start = limits.length ? allowed.map(path => ({ name: path, path })) : locations();
      const entries = await Promise.all(start.map(async entry => {
        const canonical = await openDirectory(entry.path);
        return canonical && canBrowse(canonical) ? { ...entry, path: canonical } : null;
      }));
      return { path: null, parent: null, selectable: false,
        entries: [...new Map(entries.filter(entry => entry !== null).map(entry => [entry.path, entry])).values()] };
    }
    if (!isAbsolute(path) || !canBrowse(resolve(path))) throw new HttpError(400, 'La carpeta está fuera de las rutas que UmbraStream puede explorar.');
    // Enumerating arbitrary UNC shares can trigger a Windows authentication attempt.
    if (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(path) && !allowed.some(root => contains(root, path))) {
      throw new HttpError(400, 'Pega la ruta de red en el formulario o configúrala en MEDIA_ROOTS.');
    }
    const canonical = await openDirectory(path);
    if (!canonical || !canBrowse(canonical)) throw new HttpError(400, 'No se pudo abrir esta carpeta en el servidor.');
    const directory = await opendir(canonical).catch(() => { throw new HttpError(400, 'UmbraStream no tiene acceso a esta carpeta.'); });
    const entries: { name: string; path: string }[] = [];
    let truncated = false;
    try {
      for await (const entry of directory) {
        if (!entry.isDirectory() || entry.name.startsWith('.') || !entry.name.toLocaleLowerCase().includes(filter.toLocaleLowerCase())) continue;
        const child = join(canonical, entry.name);
        if (!canBrowse(child)) continue;
        if (entries.length === 500) { truncated = true; break; }
        entries.push({ name: entry.name, path: child });
      }
    } catch {
      throw new HttpError(400, 'No se pudo leer esta carpeta en el servidor.');
    }
    entries.sort((a,b) => a.name.localeCompare(b.name, 'es', { numeric: true }));
    const parent = dirname(canonical);
    const selectable = Boolean(await checkedRoot(ctx, canonical).catch(() => null));
    return { path: canonical, parent: parent !== canonical && canBrowse(parent) ? parent : null, selectable, entries, truncated };
  });
}
