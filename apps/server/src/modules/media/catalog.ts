import { Prisma } from '@prisma/client';
import { HttpError, libraryAccess, type Context, type User } from '../../context.js';
import type { Metadata } from '../metadata/nfo.js';
import type { Technical } from '../scanning/probe.js';

export const basic = {
  parent: { select: { id: true, title: true } },
  files: { select: { id: true, duration: true, mime: true, technical: true }, orderBy: { id: 'asc' as const }, take: 1 }
} satisfies Prisma.MediaInclude;

export function visible(account: User): Prisma.MediaWhereInput {
  return { library: libraryAccess(account) };
}

export function withActivity(account: User) {
  return { ...basic, activity: { where: { userId: account.id }, take: 1 } };
}

export const artFields = { id: true, kind: true, backdrop: true, details: true, overrides: true } satisfies Prisma.MediaSelect;
type ArtFields = Prisma.MediaGetPayload<{ select: typeof artFields }>;

export function artworkLinks(row: ArtFields) {
  const detail = row.details as Metadata;
  const overrides = row.overrides as Metadata | null;
  const selected = overrides?.imageSelections;
  const base = '/api/playback/' + row.id + '/art/';
  const revision = overrides?.imageRevision ? '?v=' + overrides.imageRevision : '';
  return {
    artwork: ['show','album','gallery','photo','track','movie','episode','extra'].includes(row.kind) ? base + 'poster' + revision : null,
    backdrop: selected?.backdrop || row.backdrop || detail.backdropFile ? base + 'backdrop' + revision : null,
    logo: selected?.logo || detail.logo || detail.logoFile ? base + 'logo' + revision : null,
    thumb: selected?.thumb || detail.thumb || detail.thumbFile ? base + 'thumb' + revision : null,
    banner: selected?.banner || detail.banner || detail.bannerFile ? base + 'banner' + revision : null
  };
}

export function libraryCover(rows: ArtFields[]) {
  for (const row of rows) {
    const { banner, thumb, backdrop } = artworkLinks(row);
    if (banner || thumb || backdrop) return banner ?? thumb ?? backdrop;
  }
  const row = rows[0];
  return row ? (row.kind === 'album' || row.kind === 'gallery' ? artworkLinks(row).artwork : '/api/playback/' + row.id + '/art/still') : null;
}

export function mediaDto(row: Prisma.MediaGetPayload<{ include: ReturnType<typeof withActivity> }>) {
  const { id, libraryId, parentId, kind, title, year, overview, genres, rating, season, episode, createdAt } = row;
  const detail = row.details as Metadata;
  const overrides = row.overrides as Metadata | null;
  const selected = overrides?.imageSelections;
  const file = row.files[0];
  const tech = file?.technical as unknown as Technical | undefined;
  const activity = row.activity[0];
  return {
    id, libraryId, parentId, parentTitle: row.parent?.title ?? null, kind, title, year, overview, genres: genres.split('|').filter(Boolean), rating, season, episode, createdAt,
    ...artworkLinks(row),
    artworkProvider: detail.artworkProvider ?? null,
    artSelections: selected && Object.fromEntries(Object.entries(selected).map(([kind, choice]) => [kind, choice.source])),
    cast: detail.cast ?? [], director: detail.director ?? null, artist: detail.artist ?? null,
    album: detail.album ?? null, track: detail.track ?? null, date: detail.date ?? null, orientation: detail.orientation ?? null,
    originalTitle: detail.originalTitle ?? null, edition: overrides?.edition ?? detail.edition ?? null, extraType: detail.extraType ?? null,
    playable: Boolean(file && kind !== 'photo'), mime: file?.mime ?? null, duration: file?.duration ?? null,
    height: tech?.height ?? null,
    video: tech?.video ?? null, range: tech?.range ?? null,
    provider: detail.provider ?? null, tmdbId: detail.tmdbId ?? null,
    tvmazeId: detail.tvmazeId ?? null, anilistId: detail.anilistId ?? null, imdbId: detail.imdbId ?? null,
    activity: activity ? { position: activity.position, duration: activity.duration, watched: activity.watched, watchlist: activity.watchlist,
      favorite: activity.favorite, playedAt: activity.playedAt, updatedAt: activity.updatedAt } : null
  };
}

export async function accessible(ctx: Context, account: User, id: string) {
  const item = await ctx.db.media.findFirst({ where: { id, ...visible(account) } });
  if (!item) throw new HttpError(404, 'Contenido no encontrado.');
  return item;
}
