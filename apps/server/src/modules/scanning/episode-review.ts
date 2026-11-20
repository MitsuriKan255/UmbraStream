import { basename } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { admin, HttpError, paramsId, type Context } from '../../context.js';
import type { Metadata } from '../metadata/nfo.js';
import { tmdbEpisodeGuide } from '../metadata/providers.js';
import { tvmazeEpisodeGuide } from '../metadata/tvmaze.js';
import { settings } from '../settings/values.js';
import { numberedEpisode } from './episode-numbers.js';

type Episode = { id: string; title: string; season: number | null; episode: number | null; details: unknown; files: { relativePath: string }[] };
type ReferenceEpisode = { season: number; number: number; title: string; date?: string };
type IssueKind = 'unnumbered' | 'duplicate' | 'combined' | 'file' | 'reference';
type Issue = { kind: IssueKind; title: string; description: string; ids: string[] };
type Guide = { seasons: number[]; episodes: ReferenceEpisode[] };
const titleKey = (title: string) => title.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const label = (season: number, number: number) => 'T' + season + ' E' + number;

export function inspectEpisodes(rows: Episode[], season: number, guide?: Guide) {
  const issues: Issue[] = [];
  const occupied = new Map<number, Set<string>>();
  const regular = rows.filter(row => (row.season ?? 0) === season);
  const reference = new Map<string, ReferenceEpisode[]>();
  for (const episode of guide?.episodes ?? []) {
    const name = titleKey(episode.title);
    if (name) reference.set(name, [...(reference.get(name) ?? []), episode]);
  }
  for (const row of regular) {
    if (row.episode === null) {
      if (season) issues.push({ kind: 'unnumbered', title: row.title, description: 'El episodio no tiene un número reconocido.', ids: [row.id] });
      continue;
    }
    let end = row.episode;
    let mismatch: string | undefined;
    for (const file of row.files) {
      const position = numberedEpisode(file.relativePath);
      if (!position) continue;
      if (position.season !== season || position.first !== row.episode) {
        mismatch ??= basename(file.relativePath) + ' indica ' + label(position.season, position.first) + ', pero la ficha usa ' + label(season, row.episode) + '.';
      } else end = Math.max(end, position.last);
    }
    const nfoEnd = (row.details as Metadata).episodeEnd;
    if (nfoEnd !== undefined && nfoEnd > end && nfoEnd - row.episode <= 40) end = nfoEnd;
    if (end > row.episode) issues.push({ kind: 'combined', title: row.title,
      description: 'El mismo archivo abarca los episodios ' + row.episode + ' a ' + end + '.', ids: [row.id] });
    if (mismatch) issues.push({ kind: 'file', title: row.title, description: mismatch, ids: [row.id] });
    for (let index = row.episode; index <= end; index++) {
      const accounted = occupied.get(index) ?? new Set();
      accounted.add(row.id);
      occupied.set(index, accounted);
    }
    const name = titleKey(row.title);
    if (reference.has(name)) {
      const matches = reference.get(name)!;
      if (matches.length === 1 && (matches[0].season !== season || matches[0].number < row.episode || matches[0].number > end)) {
        issues.push({ kind: 'reference', title: row.title,
          description: 'El proveedor situa este título en ' + label(matches[0].season, matches[0].number) + '.', ids: [row.id] });
      }
    }
  }
  for (const [number, ids] of occupied) if (ids.size > 1) issues.push({ kind: 'duplicate', title: label(season, number),
    description: 'Hay varias fichas para este número de episodio.', ids: [...ids] });

  const expected = [...new Map((guide?.episodes ?? []).filter(row => row.season === season && Number.isInteger(row.number) &&
    row.number > 0 && row.number <= 9999 && /^\d{4}-\d{2}-\d{2}$/.test(row.date ?? '') && row.date! <= new Date().toISOString().slice(0, 10))
    .map(row => [row.number, row])).values()];
  const missing = expected.filter(row => !occupied.has(row.number)).sort((a, b) => a.number - b.number);
  const highest = Math.max(0, ...occupied.keys());
  const gaps: { first: number; last: number }[] = [];
  if (season && !guide) for (let index = 1; index < highest; index++) {
    if (occupied.has(index)) continue;
    const previous = gaps.at(-1);
    if (previous?.last === index - 1) previous.last = index;
    else gaps.push({ first: index, last: index });
  }
  return { indexed: regular.length, covered: occupied.size, expected: expected.length,
    missing: missing.slice(0, 500), missingTotal: missing.length, gaps: gaps.slice(0, 500), gapGroups: gaps.length, issues: issues.slice(0, 500), issueTotal: issues.length };
}

export function episodeReviewRoutes(app: FastifyInstance, ctx: Context) {
  app.get('/api/admin/episodes/:id', { config: { rateLimit: { max: 40, timeWindow: '1 minute' } } }, async request => {
    admin(request);
    const { id } = paramsId.parse(request.params);
    const input = z.object({ season: z.coerce.number().int().min(0).max(999).optional(),
      reference: z.enum(['local', 'tmdb', 'tvmaze']).default('local') }).parse(request.query);
    const series = await ctx.db.media.findFirst({ where: { id, kind: 'show' }, select: { title: true, details: true, overrides: true,
      library: { select: { name: true, externalMetadata: true, language: true } } } });
    if (!series) throw new HttpError(404, 'Serie no disponible.');
    const rows = await ctx.db.media.findMany({ where: { parentId: id, kind: 'episode', files: { some: {} } },
      select: { id: true, title: true, season: true, episode: true, details: true, files: { select: { relativePath: true } } },
      orderBy: [{ season: 'asc' }, { episode: 'asc' }, { title: 'asc' }, { id: 'asc' }] });
    const localSeasons = [...new Set(rows.map(row => row.season ?? 0))];
    const season = input.season ?? localSeasons.find(number => number > 0) ?? localSeasons[0] ?? 1;
    const meta = { ...series.details as Metadata, ...series.overrides as Metadata | null };
    const config = await settings(ctx);
    const available = {
      tmdb: series.library.externalMetadata && !!config.tmdbToken && !!(meta.linkedTmdbId || meta.tmdbId),
      tvmaze: series.library.externalMetadata && config.tvmazeEnabled && !!(meta.tvmazeId || meta.tvdbId || meta.imdbId)
    };
    let guide: Guide | undefined;
    let warning: string | undefined;
    if (input.reference !== 'local') {
      if (!available[input.reference]) warning = 'Este proveedor no está configurado o la serie no tiene un identificador compatible.';
      else {
        try {
          guide = input.reference === 'tmdb' ? await tmdbEpisodeGuide(meta.linkedTmdbId || meta.tmdbId!, season, series.library.language, config.tmdbToken)
            : await tvmazeEpisodeGuide(meta);
          if (!guide) warning = 'El proveedor no encontró la serie con sus identificadores actuales.';
        } catch { warning = 'El proveedor no respondió. Se muestran las comprobaciones locales.'; }
      }
    }
    const seasons = [...new Set([...localSeasons, ...guide?.seasons ?? [], season])].sort((a, b) => a - b);
    return { id, title: series.title, library: series.library.name, season, seasons, available, source: guide ? input.reference : 'local',
      warning, ...inspectEpisodes(rows, season, guide) };
  });
}
