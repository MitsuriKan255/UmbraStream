import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Metadata } from './nfo.js';

export const imdbIndexName = 'imdb-index.sqlite';
export const imdbTitleKey = (title: string) => title.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

export function imdbMetadata(directory: string, kind: 'movie' | 'tv' | 'episode', input: Metadata): Metadata {
  const path = join(directory, imdbIndexName);
  if ((!input.imdbId && (!input.title || kind === 'episode')) || !existsSync(path)) return {};
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const select = 'SELECT id,title,original,year,genres,rating FROM titles WHERE kind=? AND ';
    const rows = input.imdbId ? db.prepare(select + 'id=?').all(kind, input.imdbId)
      : db.prepare(select + '(title_key=? OR original_key=?)' + (input.year ? ' AND year=?' : '') + ' LIMIT 2')
        .all(kind, imdbTitleKey(input.title!), imdbTitleKey(input.originalTitle || input.title!), ...(input.year ? [input.year] : []));
    if (rows.length !== 1) return {};
    const row = rows[0] as { id: string; title: string; original: string | null; year: number | null; genres: string | null; rating: number | null };
    return { provider: 'imdb', imdbId: row.id, title: row.title, originalTitle: row.original ?? undefined, year: row.year ?? undefined,
      genres: row.genres?.split(','), rating: row.rating ?? undefined };
  } finally { db.close(); }
}
