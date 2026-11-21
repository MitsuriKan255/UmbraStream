import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { admin, audit, HttpError, libraryAccess, publicUser, type Context } from '../../context.js';
import { readJellyfin, type JellyfinItem } from './jellyfin-client.js';
import { jellyfinMatcher, type LocalItem } from './jellyfin-match.js';

const start = z.object({ url: z.string().trim().max(500), username: z.string().trim().min(1).max(160),
  password: z.string().max(500), target: z.uuid() }).strict();
const pageSize = 30;
const ttl = 30 * 60000;
const limit = { config: { rateLimit: { max: 12, timeWindow: '1 minute' } } };
const query = z.object({ offset: z.coerce.number().int().min(0).max(60000).default(0),
  status: z.enum(['all', 'matched', 'ambiguous', 'missing']).default('all') });
const path = z.object({ id: z.uuid() });
type Entry = ReturnType<ReturnType<typeof jellyfinMatcher>> & { item: JellyfinItem };
type Review = { owner: string; target: string; name: string; invalid: number; expires: number; rows: Entry[]; busy: boolean };

function summary(row: Entry) {
  const item = row.item;
  return {
    id: item.Id, title: item.Name, series: item.SeriesName, season: item.ParentIndexNumber, episode: item.IndexNumber,
    watched: !!item.UserData?.Played, favorite: !!item.UserData?.IsFavorite, position: seconds(item.UserData?.PlaybackPositionTicks),
    status: row.status, method: row.method,
    options: row.options.map(({ id, title, library, year, season, episode }) => ({ id, title, library: library.name, year, season, episode }))
  };
}
const seconds = (ticks?: number | null) => Math.min(864000, (ticks ?? 0) / 10000000);
function date(raw?: string | null) {
  const value = raw ? Date.parse(raw) : NaN;
  return Number.isFinite(value) && value > 0 ? new Date(Math.min(value, Date.now())) : null;
}
type Imported = { watched: boolean; favorite: boolean; position: number; duration: number; playedAt: Date | null };
function merge(items: JellyfinItem[]): Imported {
  const base: Imported = { watched: false, favorite: false, position: 0, duration: 0, playedAt: null };
  for (const item of items) {
    const data = item.UserData!;
    const seen = date(data.LastPlayedDate);
    const position = seconds(data.PlaybackPositionTicks);
    if ((data.Played || position) && (seen?.getTime() ?? 0) >= (base.playedAt?.getTime() ?? 0)) {
      base.playedAt = seen;
      base.position = data.Played ? 0 : position;
      base.duration = seconds(item.RunTimeTicks);
    }
    base.watched ||= !!data.Played;
    base.favorite ||= !!data.IsFavorite;
  }
  return base;
}

export function jellyfinRoutes(app: FastifyInstance, ctx: Context) {
  const reviews = new Map<string, Review>();
  const loading = new Set<string>();
  const prune = () => { for (const [key, review] of reviews) if (!review.busy && Date.now() > review.expires) reviews.delete(key); };
  function reviewFor(id: string, owner: string) {
    prune();
    const review = reviews.get(id);
    if (!review || review.owner !== owner) throw new HttpError(404, 'La vista previa caducó. Prepara una nueva importación.');
    return review;
  }
  function page(review: Review, options: z.infer<typeof query>) {
    const counts = { matched: 0, ambiguous: 0, missing: 0 };
    for (const row of review.rows) counts[row.status]++;
    const visible = options.status === 'all' ? review.rows : review.rows.filter(row => row.status === options.status);
    return { source: review.name, invalid: review.invalid, counts, total: visible.length, offset: options.offset,
      items: visible.slice(options.offset, options.offset + pageSize).map(summary) };
  }

  app.post('/api/admin/jellyfin/preview', limit, async request => {
    const owner = admin(request);
    const input = start.parse(request.body);
    prune();
    if (loading.has(owner.id) || loading.size >= 2 || [...reviews.values()].some(row => row.owner === owner.id && row.busy)) {
      throw new HttpError(409, 'Ya hay una importación en curso. Espera a que termine.');
    }
    const target = await ctx.db.user.findFirst({ where: { id: input.target, active: true }, select: publicUser });
    if (!target) throw new HttpError(404, 'Selecciona una cuenta activa de UmbraStream.');
    if (loading.has(owner.id) || loading.size >= 2) throw new HttpError(409, 'Ya hay una importación en curso.');
    loading.add(owner.id);
    const controller = new AbortController();
    const disconnect = () => controller.abort();
    request.raw.socket.once('close', disconnect);
    try {
      const source = await readJellyfin(input.url, input.username, input.password, controller.signal);
      if (source.catalog.length && !source.catalog.some(item => item.UserData)) {
        throw new HttpError(422, 'Jellyfin no devolvió actividad para este usuario.');
      }
      const items: LocalItem[] = await ctx.db.media.findMany({
        where: { kind: { in: ['movie', 'show', 'episode'] }, library: libraryAccess(target),
          OR: [{ kind: 'show' }, { files: { some: {} } }] },
        select: { id: true, kind: true, title: true, year: true, season: true, episode: true, details: true, overrides: true, parentId: true,
          library: { select: { name: true } }, files: { select: { relativePath: true, root: { select: { path: true } } } } }
      });
      const match = jellyfinMatcher(items, source.catalog);
      const distinct = new Map(source.catalog.map(item => [item.Id, item]));
      const rows = [...distinct.values()].filter(item => item.UserData &&
        (item.UserData.IsFavorite || item.UserData.Played || seconds(item.UserData.PlaybackPositionTicks) > 0)).map(item => ({ item, ...match(item) }));
      for (const [key, review] of reviews) if (review.owner === owner.id && !review.busy) reviews.delete(key);
      if (reviews.size >= 8) {
        const idle = [...reviews].find(([, review]) => !review.busy);
        if (idle) reviews.delete(idle[0]);
      }
      if (reviews.size >= 8) throw new HttpError(409, 'El servidor ya está preparando otras importaciones.');
      const id = randomUUID();
      const review = { owner: owner.id, target: target.id, name: source.name, invalid: source.invalid, expires: Date.now() + ttl, rows, busy: false };
      reviews.set(id, review);
      return { id, ...page(review, { offset: 0, status: 'all' }) };
    } finally {
      loading.delete(owner.id);
      request.raw.socket.removeListener('close', disconnect);
    }
  });

  app.get('/api/admin/jellyfin/:id', async request => {
    const owner = admin(request);
    return page(reviewFor(path.parse(request.params).id, owner.id), query.parse(request.query));
  });

  app.post('/api/admin/jellyfin/:id/apply', limit, async request => {
    const owner = admin(request);
    const { id } = path.parse(request.params);
    const review = reviewFor(id, owner.id);
    const { choices, skip } = z.object({ choices: z.record(z.string().max(36), z.uuid()), skip: z.array(z.string().max(36)).max(60000).default([]) }).strict().parse(request.body);
    if (review.busy) throw new HttpError(409, 'Esta importación ya está en curso.');
    review.busy = true;
    let updated = 0;
    let unchanged = 0;
    let skipped = 0;
    try {
      const target = await ctx.db.user.findFirst({ where: { id: review.target, active: true }, select: publicUser });
      if (!target) throw new HttpError(404, 'La cuenta de destino ya no está disponible.');
      const accepted = new Map<string, JellyfinItem[]>();
      const excluded = new Set(skip);
      for (const row of review.rows) {
        const picked = row.status === 'matched' && !excluded.has(row.item.Id) ? row.options[0] :
          row.status === 'ambiguous' ? row.options.find(candidate => candidate.id === choices[row.item.Id]) : undefined;
        if (!picked) { skipped++; continue; }
        const items = accepted.get(picked.id) ?? [];
        items.push(row.item);
        accepted.set(picked.id, items);
      }
      const ids = [...accepted.keys()];
      for (let offset = 0; offset < ids.length; offset += 100) {
        const chunk = ids.slice(offset, offset + 100);
        const tally = await ctx.db.$transaction(async tx => {
          const fresh = await tx.user.findUnique({ where: { id: target.id }, select: publicUser });
          if (!fresh?.active) throw new HttpError(409, 'La cuenta de destino dejó de estar activa durante la importación.');
          const records = await tx.media.findMany({ where: { id: { in: chunk }, library: libraryAccess(fresh) },
            select: { id: true, kind: true, activity: { where: { userId: fresh.id } },
              files: { take: 1, orderBy: { id: 'asc' }, select: { duration: true } } } });
          let changed = 0;
          for (const record of records) {
            if (!record.files.length && record.kind !== 'show') continue;
            const from = merge(accepted.get(record.id)!);
            const previous = record.activity[0];
            const newer = Boolean(from.playedAt && (!previous?.playedAt || from.playedAt > previous.playedAt));
            const playing = record.kind !== 'show' && (!previous?.playedAt && !previous?.position && !previous?.watched || newer);
            const duration = record.files[0]?.duration ?? from.duration;
            const position = duration > 0 ? Math.min(from.position, Math.max(0, duration - 1)) : from.position;
            const watched = Boolean(previous?.watched || from.watched && (playing || record.kind === 'show' && !previous?.playedAt));
            const favorite = Boolean(previous?.favorite || from.favorite);
            const progress = playing && (from.watched || position > 0) ? {
              position: watched ? 0 : position, duration, playedAt: from.playedAt ?? (position > 0 && !watched ? new Date(1) : null)
            } : {};
            if ((previous?.watched ?? false) === watched && (previous?.favorite ?? false) === favorite &&
                (progress.position === undefined || previous?.position === progress.position && previous?.playedAt?.getTime() === progress.playedAt?.getTime())) continue;
            const key = { userId: fresh.id, mediaId: record.id };
            const values = { watched, favorite, ...progress };
            await tx.activity.upsert({ where: { userId_mediaId: key }, create: { ...key, ...values }, update: values });
            changed++;
          }
          return { changed, present: records.length };
        }, { timeout: 10000 });
        updated += tally.changed;
        unchanged += tally.present - tally.changed;
        skipped += chunk.length - tally.present;
      }
      await audit(ctx, owner.username, 'jellyfin.import', target.username + ' · ' + updated + ' elementos actualizados');
      reviews.delete(id);
      return { updated, unchanged, skipped };
    } finally { review.busy = false; }
  });
}
