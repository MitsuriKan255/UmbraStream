import { basename } from 'node:path';
import { stem } from './names.js';

export function numberedEpisode(path: string) {
  const name = basename(stem(path));
  const x = /(?:^|[^0-9])(\d{1,3})x(\d{1,4})(?!\d)(?:(?:[ ._]*-[ ._]*(?:\d{1,3}x)?|[ ._]*x)(\d{1,4})(?!\d))?/i.exec(name);
  const e = /s(\d{1,3})[ ._-]*e(\d{1,4})(?!\d)(?:(?:[ ._]*-[ ._]*e|[ ._]*e)(\d{1,4})(?!\d))?/i.exec(name);
  const parts = e ?? x;
  if (!parts) return undefined;
  const season = Number(parts[1]);
  const first = Number(parts[2]);
  const last = parts[3] === undefined ? first : Number(parts[3]);
  return { season, first, last: last >= first && last - first <= 40 ? last : first };
}
