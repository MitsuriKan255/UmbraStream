import { basename, dirname } from 'node:path';
import type { Metadata } from '../metadata/nfo.js';

const folderTypes: Record<string, string> = {
  extras: 'Extra', trailers: 'Tráiler', interviews: 'Entrevista', 'deleted scenes': 'Escena eliminada',
  'behind the scenes': 'Detrás de cámaras', featurettes: 'Reportaje', openings: 'Opening', endings: 'Ending'
};
const suffixTypes: Record<string, string> = {
  trailer: 'Tráiler', interview: 'Entrevista', deleted: 'Escena eliminada', behindthescenes: 'Detrás de cámaras',
  featurette: 'Reportaje', scene: 'Escena', short: 'Corto', other: 'Extra', ncop: 'Opening', nced: 'Ending', opening: 'Opening', ending: 'Ending'
};

export function scanExtra(path: string): Pick<Metadata, 'extraType' | 'extraFolder'> | undefined {
  let folder = dirname(path);
  const name = basename(path);
  const suffix = (/-([\w]+)\.[^.]+$/.exec(name) ?? /^(ncop|nced)\d*\b/i.exec(name))?.[1]?.toLowerCase();
  const type = suffix ? suffixTypes[suffix] : undefined;
  const segments = folder.split('/');
  for (let index = segments.length - 1; index >= 1; index--) {
    const match = folderTypes[segments[index].toLowerCase()];
    if (match) {
      folder = segments.slice(0, index).join('/');
      return { extraType: type ?? match, extraFolder: folder };
    }
  }
  return type && folder !== '.' ? { extraType: type, extraFolder: folder } : undefined;
}
