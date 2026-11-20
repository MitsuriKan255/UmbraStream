import { Prisma, type Media } from '@prisma/client';
import type { Context } from '../../context.js';
import type { Metadata } from '../metadata/nfo.js';
import { genreStorage } from './catalog.js';
import { episodeName } from './names.js';
import { compatible, matchKeys, sameItem, type CatalogEntry } from './matches.js';

const versionKey = 'catalogOrganizationVersion';
const version = '1';

function matchable(item: Media): CatalogEntry {
  return { ...item, details: item.details as Metadata, overrides: item.overrides as Metadata | null };
}

async function merge(tx: Prisma.TransactionClient, keep: Media, copies: Media[], nested = false) {
  const ids = copies.map(item => item.id);
  const activity = await tx.activity.findMany({ where: { mediaId: { in: [keep.id, ...ids] } } });
  const histories = new Map<string, typeof activity>();
  for (const entry of activity) {
    const entries = histories.get(entry.userId) ?? [];
    entries.push(entry);
    histories.set(entry.userId, entries);
  }
  for (const [userId, entries] of histories) {
    if (!entries.some(entry => entry.mediaId !== keep.id)) continue;
    const latest = entries.reduce((a, b) => (b.playedAt?.getTime() ?? 0) > (a.playedAt?.getTime() ?? 0) ? b : a);
    const state = {
      position: latest.position, duration: latest.duration, playedAt: latest.playedAt,
      updatedAt: new Date(Math.max(...entries.map(entry => entry.updatedAt.getTime()))),
      watched: entries.some(entry => entry.watched), favorite: entries.some(entry => entry.favorite), watchlist: entries.some(entry => entry.watchlist)
    };
    await tx.activity.upsert({ where: { userId_mediaId: { userId, mediaId: keep.id } },
      update: state, create: { userId, mediaId: keep.id, ...state } });
  }
  await tx.mediaFile.updateMany({ where: { mediaId: { in: ids } }, data: { mediaId: keep.id } });

  if (nested) {
    // A special may have a movie NFO or no episode number at all.
    const children = await tx.media.findMany({ where: { parentId: { in: ids } }, select: { id: true, episode: true, season: true, details: true } });
    for (const child of children) {
      const episode = child.season === 0 ? child.episode : null;
      const details = { ...(child.details as Prisma.JsonObject), season: 0, episode };
      await tx.media.update({ where: { id: child.id }, data: { parentId: keep.id, season: 0, episode, details } });
    }
  } else {
    await tx.media.updateMany({ where: { parentId: { in: ids } }, data: { parentId: keep.id } });
  }

  const overrides = Object.assign({}, ...copies.map(item => item.overrides), keep.overrides) as Metadata;
  const details = (nested ? keep.details : Object.assign({}, ...copies.map(item => item.details), keep.details)) as Metadata;
  const effective = { ...details, ...overrides };
  if (Object.keys(overrides).length || !nested) {
    await tx.media.update({ where: { id: keep.id }, data: {
      details: details as Prisma.InputJsonObject,
      ...(Object.keys(overrides).length ? { overrides: overrides as Prisma.InputJsonObject } : {}),
      title: effective.title || keep.title,
      year: effective.year ?? null, overview: effective.overview ?? null, rating: effective.rating ?? null,
      genres: effective.genres ? genreStorage(effective.genres) : keep.genres,
      artwork: effective.artwork ?? null, backdrop: effective.backdrop ?? null
    } });
  }
  await tx.media.deleteMany({ where: { id: { in: ids } } });
}

async function mergeMatches(tx: Prisma.TransactionClient, items: Media[]) {
  const groups: Media[][] = [];
  const byKey = new Map<string, Set<Media[]>>();
  const entries = new Map(items.map(item => [item.id, matchable(item)]));
  for (const item of items) {
    const entry = entries.get(item.id)!;
    const keys = matchKeys(entry);
    if (!keys.length) continue;
    const matches = new Set(keys.flatMap(key => [...(byKey.get(key) ?? [])]));
    const group = [...matches].find(candidates => candidates.every(candidate => compatible(entry, entries.get(candidate.id)!))) ?? [];
    if (!group.length) groups.push(group);
    group.push(item);
    for (const key of keys) {
      if (!byKey.has(key)) byKey.set(key, new Set());
      byKey.get(key)!.add(group);
    }
  }
  let merged = 0;
  for (const [keep, ...copies] of groups) {
    if (!copies.length) continue;
    await merge(tx, keep, copies);
    merged += copies.length;
  }
  return merged;
}

export async function organizeLibrary(ctx: Context, libraryId: string, signal?: AbortSignal) {
  return ctx.db.$transaction(async tx => {
    signal?.throwIfAborted();
    const where = { libraryId };
    const orderBy = [{ createdAt: 'asc' }, { id: 'asc' }] satisfies Prisma.MediaOrderByWithRelationInput[];
    const top = await tx.media.findMany({ where: { ...where, kind: { in: ['show', 'movie'] } }, orderBy });
    const byIdentity = new Map(top.filter(item => item.kind === 'show').map(item => [item.identity, item]));
    const nested = new Map<Media, Media[]>();
    const moved = new Set<string>();
    for (const item of byIdentity.values()) {
      const slash = item.identity.indexOf('/');
      const path = item.identity.slice(slash + 1);
      if (slash < 0 || !path) continue;
      const parsed = episodeName(path + '/video.mkv');
      if (!parsed.supplemental || !parsed.seriesPath) continue;
      const parent = byIdentity.get(item.identity.slice(0, slash + 1) + parsed.seriesPath);
      if (!parent || parent.id === item.id) continue;
      const identified = matchable(item);
      const { tmdbId, tvdbId, imdbId, tvmazeId } = identified.details;
      if ((tmdbId || tvdbId || imdbId || tvmazeId || identified.overrides?.linkedTmdbId) && !sameItem(identified, matchable(parent))) continue;
      const copies = nested.get(parent) ?? [];
      copies.push(item);
      nested.set(parent, copies);
      moved.add(item.id);
    }
    for (const [keep, copies] of nested) await merge(tx, keep, copies, true);
    const currentTop = nested.size ? await tx.media.findMany({ where: { ...where, kind: { in: ['show', 'movie'] } }, orderBy }) : top;
    const merged = await mergeMatches(tx, currentTop);
    const episodes = await tx.media.findMany({ where: { ...where, kind: 'episode', episode: { not: null } }, orderBy });
    const result = moved.size + merged + await mergeMatches(tx, episodes);
    signal?.throwIfAborted();
    return result;
  }, { timeout: 20000 });
}

export async function upgradeCatalog(ctx: Context) {
  if ((await ctx.db.setting.findUnique({ where: { key: versionKey } }))?.value === version) return;
  const libraries = await ctx.db.library.findMany({ where: { kind: { in: ['show', 'movie'] } }, select: { id: true } });
  for (const library of libraries) await organizeLibrary(ctx, library.id);
  await ctx.db.setting.upsert({ where: { key: versionKey }, create: { key: versionKey, value: version }, update: { value: version } });
}
