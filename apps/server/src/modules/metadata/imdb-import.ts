import { createReadStream } from 'node:fs';
import { rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { DatabaseSync } from 'node:sqlite';
import { createGunzip } from 'node:zlib';
import { randomUUID } from 'node:crypto';
import { imdbIndexName, imdbTitleKey } from './imdb.js';

async function dataset(name: string, fixture?: string) {
  if (fixture) return createReadStream(join(fixture, name));
  const response = await fetch('https://datasets.imdbws.com/' + name, { redirect: 'error', signal: AbortSignal.timeout(420_000) });
  if (!response.ok || !response.body) throw new Error('IMDb respondió con un error (' + response.status + ').');
  return Readable.from(response.body as unknown as AsyncIterable<Uint8Array>);
}

async function load(db: DatabaseSync, name: string, header: string, put: (row: string[]) => void, fixture?: string) {
  const input = await dataset(name, fixture);
  const gzip = createGunzip();
  input.once('error', (error: Error) => gzip.destroy(error));
  const lines = createInterface({ input: input.pipe(gzip), crlfDelay: Infinity });
  db.exec('BEGIN');
  let first = true;
  try {
    for await (const line of lines) {
      if (first) {
        first = false;
        if (!line.startsWith(header)) throw new Error('El formato del catálogo IMDb no es válido.');
      } else if (line) put(line.split('\t'));
    }
    if (first) throw new Error('IMDb devolvió un catálogo vacío.');
    db.exec('COMMIT');
  } finally { input.destroy(); gzip.destroy(); lines.close(); }
}

const [, , target, fixture] = process.argv;
const temporary = join(target, '.imdb-' + randomUUID() + '.sqlite');
let db: DatabaseSync | undefined;
try {
  db = new DatabaseSync(temporary);
  db.exec('CREATE TABLE titles(id TEXT PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL, original TEXT, year INTEGER, genres TEXT, title_key TEXT, original_key TEXT, rating REAL) WITHOUT ROWID');
  const insert = db.prepare('INSERT INTO titles VALUES (?,?,?,?,?,?,?,?,NULL)');
  const update = db.prepare('UPDATE titles SET rating=? WHERE id=?');
  await load(db, 'title.basics.tsv.gz', 'tconst\ttitleType\tprimaryTitle\t', ([id, type, title, original, adult, year, , , genres]) => {
    const kind = type === 'movie' || type === 'tvMovie' ? 'movie' : type === 'tvSeries' || type === 'tvMiniSeries' ? 'tv' : type === 'tvEpisode' ? 'episode' : null;
    if (!kind || adult !== '0' || !/^tt\d{4,14}$/.test(id) || !title || title === '\\N') return;
    const originalTitle = original && original !== '\\N' ? original : null;
    insert.run(id, kind, title, originalTitle, /^\d{4}$/.test(year) ? Number(year) : null, genres && genres !== '\\N' ? genres : null,
      kind === 'episode' ? null : imdbTitleKey(title), kind === 'episode' || !originalTitle ? null : imdbTitleKey(originalTitle));
  }, fixture);
  await load(db, 'title.ratings.tsv.gz', 'tconst\taverageRating\t', ([id, rating]) => {
    const value = Number(rating);
    if (value > 0 && value <= 10) update.run(value, id);
  }, fixture);
  db.exec('CREATE INDEX titles_by_title ON titles(kind,title_key,year) WHERE title_key IS NOT NULL; CREATE INDEX titles_by_original ON titles(kind,original_key,year) WHERE original_key IS NOT NULL');
  db.close();
  db = undefined;
  await rename(temporary, join(target, imdbIndexName));
} finally {
  db?.close();
  await rm(temporary, { force: true });
}
