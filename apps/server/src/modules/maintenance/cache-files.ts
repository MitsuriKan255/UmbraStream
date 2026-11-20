import { lstat, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';

export type CacheSize = { bytes: number; files: number };
export const emptyCache = (): CacheSize => ({ bytes: 0, files: 0 });

export async function cacheFiles(directory: string, pattern: RegExp, remove = false): Promise<CacheSize> {
  const info = await lstat(directory).catch(error => {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  });
  if (!info?.isDirectory()) return emptyCache();
  const entries = await readdir(directory, { withFileTypes: true }).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const result = emptyCache();
  for (const entry of entries) {
    if (!entry.isFile() || !pattern.test(entry.name)) continue;
    const path = join(directory, entry.name);
    try {
      const info = await lstat(path);
      if (!info.isFile()) continue;
      if (remove) await rm(path);
      result.bytes += info.size;
      result.files++;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  return result;
}
