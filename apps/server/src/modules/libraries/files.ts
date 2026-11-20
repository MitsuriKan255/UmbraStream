import { constants } from 'node:fs';
import { lstat, open, realpath, stat } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { HttpError, type Context } from '../../context.js';

export function contains(root: string, path: string) {
  const part = relative(root, path);
  return part !== '..' && !part.startsWith('..' + sep) && !isAbsolute(part);
}

export async function checkedRoot(ctx: Context, path: string) {
  if (!isAbsolute(path)) throw new HttpError(400, 'Indica una ruta absoluta del servidor.');
  let canonical;
  try {
    canonical = await realpath(path);
    if (!(await stat(canonical)).isDirectory()) throw new Error();
  } catch { throw new HttpError(400, 'No se puede abrir una de las carpetas indicadas.'); }
  if (resolve(canonical, '..') === canonical) throw new HttpError(400, 'Selecciona una subcarpeta específica.');
  if (contains(canonical, ctx.config.DATA_DIR) || contains(ctx.config.DATA_DIR, canonical)) {
    throw new HttpError(400, 'Las carpetas multimedia deben estar separadas de los datos internos.');
  }
  if (ctx.config.MEDIA_ROOTS.length) {
    const allowed = await Promise.all(ctx.config.MEDIA_ROOTS.map(root => realpath(root).catch(() => null)));
    if (!allowed.some(root => root && contains(root, canonical))) throw new HttpError(400, 'La carpeta está fuera de MEDIA_ROOTS.');
  }
  return canonical;
}

export async function safePath(root: string, part: string) {
  if (!part || isAbsolute(part)) throw new HttpError(404, 'Archivo no disponible.');
  const absolute = resolve(root, part);
  if (!contains(root, absolute) || absolute === root) throw new HttpError(404, 'Archivo no disponible.');
  try {
    if (await realpath(root) !== root || await realpath(absolute) !== absolute ||
      !(await lstat(absolute)).isFile()) throw new Error();
    return absolute;
  } catch {
    throw new HttpError(404, 'Archivo no disponible.');
  }
}

export async function openLocal(root: string, part: string) {
  const path = await safePath(root, part);
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    .catch(() => { throw new HttpError(404, 'Archivo no disponible.'); });
  try {
    const info = await file.stat();
    if (!info.isFile() || await realpath(path) !== path) throw new HttpError(404, 'Archivo no disponible.');
    return { path, file, info };
  } catch (error) {
    await file.close();
    throw error;
  }
}

export async function localText(root: string, part: string, limit: number) {
  const { file, info } = await openLocal(root, part);
  try {
    if (info.size > limit) throw new HttpError(422, 'El archivo auxiliar supera el límite de tamaño.');
    const buffer = Buffer.alloc(info.size);
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
    return buffer.subarray(0, bytesRead).toString('utf8').replace(/^\uFEFF/, '');
  } finally { await file.close(); }
}
