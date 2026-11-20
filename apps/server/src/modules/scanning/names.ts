import { basename, dirname, extname, sep } from 'node:path';

function supplementalFolder(name: string) {
  return /^(?:specials?|especiales|extras?|bonuses|bonus|movies?|pel[ií]culas?|trailers?|tráilers?|ovas?|onas?)$/i.test(name);
}

export function stem(path: string) { return path.slice(0, path.length - extname(path).length); }
export function clean(name: string) {
  return name.replace(/\s*\[[^\]]*\]/g, '').replace(/[._]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 240);
}

export function episodeName(relative: string) {
  const name = basename(stem(relative));
  const parts = dirname(relative).split(sep).filter(part => part !== '.');
  const boundary = parts.findIndex(part => supplementalFolder(part) || /^(?:season|temporada|s)[ ._-]*\d+$/i.test(part));
  const supplemental = boundary >= 0 && parts.slice(boundary).some(supplementalFolder);
  const folderSeason = boundary >= 0 ? Number(parts[boundary].match(/\d+/)?.[0] ?? 0) : undefined;
  const marker = /s(\d{1,3})[ ._-]*e(\d{1,4})(?!\d)|\b(\d{1,3})x(\d{1,4})(?!\d)/i.exec(name);
  const numbered = !supplemental && folderSeason !== undefined && /^(?:ep(?:isod(?:e|io))?[ ._-]*)?(\d{1,4})(?:[ ._-]|$)/i.exec(name);
  const seriesPath = parts.slice(0, boundary >= 0 ? boundary : parts.length).join(sep);
  const title = clean(marker ? name.slice(marker.index + marker[0].length).replace(/^[\s._-]+/, '') : numbered ? name.slice(numbered[0].length).replace(/^[\s._-]+/, '') : name);
  const markerSeason = marker ? Number(marker[1] ?? marker[3]) : undefined;
  return {
    seriesPath, supplemental, show: clean(basename(seriesPath) || (marker ? name.slice(0, marker.index).replace(/[ ._-]+$/, '') : '')),
    season: supplemental ? 0 : markerSeason ?? folderSeason ?? 1,
    episode: marker && (!supplemental || markerSeason === 0) ? Number(marker[2] ?? marker[4]) : numbered ? Number(numbered[1]) : undefined,
    title
  };
}
