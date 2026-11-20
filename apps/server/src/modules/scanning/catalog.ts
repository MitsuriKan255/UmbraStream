import { Prisma, type Library, type LibraryRoot, type MediaFile } from '@prisma/client';
import { basename, dirname, join, relative } from 'node:path';
import exifr from 'exifr';
import sharp from 'sharp';
import type { Context } from '../../context.js';
import type { LibraryOptions } from '../libraries/option-values.js';
import { safePath } from '../libraries/files.js';
import { readNfo, type ArtworkKind, type Metadata } from '../metadata/nfo.js';
import { MetadataProviders } from '../metadata/providers.js';
import { MetadataResolver, type ProviderSettings } from '../metadata/resolve.js';
import { mergeMetadata, possibleArtworkFiles } from '../metadata/artwork.js';
import { format, probe, probeVersion, type Technical } from './probe.js';
import { clean, episodeName, stem } from './names.js';
import { scanExtra } from './local-extras.js';
import { sameItem } from './matches.js';

type Row = { identity: string; kind: string; title: string; season?: number; episode?: number; meta: Metadata };
type Candidate = { path: string; size: number; modifiedMs: number };
type Settings = ProviderSettings & { musicbrainzContact: string };

export function genreStorage(genres: string[] = []) {
  return '|' + [...new Set(genres.map(genre => genre.replace(/\|/g, '').trim().slice(0, 80)).filter(Boolean))].join('|') + '|';
}

function dataOf(row: Row, overrides: Prisma.JsonValue | undefined) {
  const meta = { ...row.meta, ...(overrides as Metadata | null) };
  return {
    identity: row.identity, kind: row.kind, title: meta.title || row.title, season: row.season ?? null, episode: row.episode ?? null,
    year: meta.year ?? null, overview: meta.overview ?? null, genres: genreStorage(meta.genres),
    rating: meta.rating ?? null, artwork: meta.artwork ?? null, backdrop: meta.backdrop ?? null,
    details: JSON.parse(JSON.stringify({ ...row.meta, title: row.meta.title || row.title })) as Prisma.InputJsonValue
  };
}

async function persist(tx: Prisma.TransactionClient, libraryId: string, row: Row, parentId?: string, previousId?: string) {
  const key = { libraryId_identity: { libraryId, identity: row.identity } };
  let current = await tx.media.findUnique({ where: key });
  if (!current && previousId && (row.kind === 'movie' || row.kind === 'episode')) {
    const previous = await tx.media.findUnique({ where: { id: previousId }, include: { _count: { select: { files: true } } } });
    if (previous && sameItem({ ...previous, details: previous.details as Metadata, overrides: previous.overrides as Metadata | null },
        { ...row, parentId, details: row.meta })) {
      // Reuse the consolidated entry. Its primary copy owns the metadata when several files remain.
      if (previous._count.files > 1) return { id: previous.id };
      current = previous;
    }
  }
  const data = dataOf(row, current?.overrides);
  if (current) data.identity = current.identity;
  if (current && current.parentId === (parentId ?? null) && Object.entries(data).every(([field, value]) =>
    JSON.stringify(current[field as keyof typeof current] ?? null) === JSON.stringify(value ?? null))) {
    return { id: current.id };
  }
  if (current) return tx.media.update({ where: { id: current.id }, data: { ...data, parentId }, select: { id: true } });
  return tx.media.create({ data: { ...data, libraryId, parentId }, select: { id: true } });
}

export class CatalogScan {
  private providers = new MetadataProviders();
  private resolver: MetadataResolver;
  private links = new Map<string, Promise<string | undefined>>();
  private sidecars = new Map<string, Promise<Metadata>>();
  private shows = new Map<string, { row: Row; input: Metadata; remote: Metadata; linked: string | undefined }>();
  private showIds = new Map<string, string>();

  constructor(private ctx: Context, private library: Library, private options: Settings,
    private preferences: LibraryOptions, private signal: AbortSignal, private report: (file: string, message: string) => Promise<void>) {
    this.resolver = new MetadataResolver(ctx.config.DATA_DIR, options, library.language, preferences);
  }

  private async optional(file: string, action: () => Promise<Metadata>): Promise<Metadata> {
    try { return await action(); }
    catch (error) {
      this.signal.throwIfAborted();
      await this.report(file, error instanceof Error ? error.message.slice(0, 240) : 'No se pudieron cargar los metadatos.');
      return {};
    }
  }

  private async nfo(root: LibraryRoot, path: string) {
    if (!this.preferences.readNfo) return {};
    const key = root.id + '/' + path;
    let lookup = this.sidecars.get(key);
    if (!lookup) {
      lookup = this.optional(path, () => readNfo(root.path, path));
      this.sidecars.set(key, lookup);
    }
    return lookup;
  }

  private async art(root: LibraryRoot, paths: string[]) {
    for (const path of paths) {
      try {
        await safePath(root.path, path);
        return { rootId: root.id, path };
      } catch { /* Try the next conventional filename. */ }
    }
  }

  private async imageFiles(root: LibraryRoot, folder: string, named?: string) {
    const locate = async (kind: ArtworkKind) => (await Promise.all(possibleArtworkFiles(kind, folder, named).map(path => this.art(root, [path]))))
      .filter(file => file !== undefined);
    const [poster, backdrop, logo, thumb, banner] = await Promise.all([locate('poster'), locate('backdrop'), locate('logo'), locate('thumb'), locate('banner')]);
    const localImages = { poster, backdrop, logo, thumb, banner };
    return { localImages, artFile: poster[0], backdropFile: backdrop[0], logoFile: logo[0], thumbFile: thumb[0], bannerFile: banner[0] };
  }

  private linked(identity: string) {
    const known = this.links.get(identity);
    if (known) return known;
    const result = this.ctx.db.media.findUnique({
      where: { libraryId_identity: { libraryId: this.library.id, identity } }, select: { overrides: true }
    }).then(row => (row?.overrides as { linkedTmdbId?: string } | null)?.linkedTmdbId);
    this.links.set(identity, result);
    return result;
  }

  private async showFolder(root: LibraryRoot, path: string) {
    let folder = path;
    while (folder && folder !== '.') {
      const metadata = await this.nfo(root, join(folder, 'tvshow.nfo'));
      if (Object.keys(metadata).length) return { folder, metadata };
      folder = dirname(folder);
    }
    const metadata = await this.nfo(root, 'tvshow.nfo');
    return { folder: Object.keys(metadata).length ? '' : undefined, metadata };
  }

  async index(root: LibraryRoot, candidate: Candidate, old: MediaFile | undefined, full: boolean) {
    const absolute = await safePath(root.path, candidate.path);
    const [mime] = format(absolute)!;
    const identical = !full && old?.size === BigInt(candidate.size) && old.modifiedMs === candidate.modifiedMs && (old.technical as { version?: number }).version === probeVersion;
    const type = this.library.kind;
    const filename = clean(basename(stem(absolute))) || basename(absolute);
    const folder = dirname(candidate.path);
    const identity = root.id + '/' + candidate.path;
    const extra = ['movie', 'show'].includes(type) ? scanExtra(candidate.path) : undefined;
    let technical: Technical = { audioTracks: [], subtitles: [] };
    let duration: number | null = null;
    let tags: Record<string, string> = {};
    let photo: Metadata = {};
    if (type === 'photo') {
      const image = await sharp(absolute, { limitInputPixels: 70_000_000 }).metadata();
      if (!['jpeg', 'png', 'webp', 'gif', 'heif'].includes(image.format)) throw new Error('El formato de la imagen no coincide con un tipo permitido.');
      const exif = image.exif
        ? await exifr.parse(image.exif, { pick: ['DateTimeOriginal', 'CreateDate', 'Orientation'] }).catch(() => null)
        : null;
      const date = exif?.DateTimeOriginal ?? exif?.CreateDate;
      photo = { date: date instanceof Date && Number.isFinite(date.getTime()) ? date.toISOString() : new Date(candidate.modifiedMs).toISOString(),
        orientation: image.orientation ?? exif?.Orientation ?? 1 };
      technical = { ...technical, width: image.width, height: image.height };
    } else if (identical) {
      technical = old.technical as unknown as Technical;
      duration = old.duration;
      tags = (old.technical as { tags?: Record<string, string> }).tags ?? {};
    } else {
      try {
        ({ technical, duration, tags } = await probe(this.ctx, absolute, this.signal));
        if ((type === 'music' && !technical.audio) || (type !== 'music' && !technical.video)) throw new Error();
      } catch {
        this.signal.throwIfAborted();
        throw new Error('FFprobe no pudo leer una pista multimedia válida.');
      }
    }
    this.signal.throwIfAborted();
    const local = type === 'photo' ? {} : await this.nfo(root, stem(candidate.path) + '.nfo');
    const { musicbrainzContact } = this.options;
    const external = this.library.externalMetadata;
    const { embeddedTitles, embeddedEpisodes } = this.preferences;
    const preference = this.preferences.metadataPriority === 'inherit' ? this.options.metadataPriority : this.preferences.metadataPriority;
    const embeddedNumber = (...keys: string[]) => {
      const value = keys.map(key => tags[key]).find(value => value && /^\d{1,4}$/.test(value));
      return value === undefined ? undefined : Number(value);
    };
    const combine = (remote: Metadata, local: Metadata, linked?: string): Metadata =>
      linked || preference === 'provider' ? mergeMetadata(remote, local) : mergeMetadata(local, remote);
    const lookup = (action: () => Promise<Metadata>) => this.optional(candidate.path, action);
    const collection = (kind: 'movie' | 'tv', input: Metadata) => external ? this.resolver.collection(kind, input, lookup) : { remote: {}, artwork: {} };
    const artworkOrder = this.preferences.artworkPriority === 'inherit' ? this.options.artworkPriority : this.preferences.artworkPriority;
    const remoteImagesFirst = artworkOrder === 'provider';
    let parent: Row | undefined;
    let row: Row;

    if (type === 'show') {
      const parsed = episodeName(candidate.path);
      const { folder: discovered, metadata: group } = await this.showFolder(root, folder);
      const seriesPath = discovered ?? parsed.seriesPath;
      const numbers = discovered === undefined ? parsed : episodeName(relative(discovered || '.', candidate.path));
      const season = numbers.supplemental ? 0 : local.season ?? (embeddedEpisodes ? embeddedNumber('season_number', 'season') : undefined) ?? numbers.season;
      const episode = !numbers.supplemental || local.season === 0 ? local.episode ?? (embeddedEpisodes && !numbers.supplemental ? embeddedNumber('episode_sort', 'episode_number', 'episode') : undefined) ?? numbers.episode : numbers.episode;
      const seasonMeta = await this.nfo(root, join(folder, 'season.nfo'));
      const title = group.title || local.showTitle || clean(basename(seriesPath)) || parsed.show || this.library.name;
      const showIdentity = 'show:' + root.id + '/' + (seriesPath || title.toLowerCase());
      let show = this.shows.get(showIdentity);
      if (!show) {
        const linked = await this.linked(showIdentity);
        const input = { title, ...group, ...(linked ? { tmdbId: linked } : {}) };
        const [{ remote, artwork }, localFiles] = await Promise.all([collection('tv', input), this.imageFiles(root, seriesPath)]);
        const row = { identity: showIdentity, kind: 'show', title, meta: { ...combine(remote, input, linked), ...artwork, ...localFiles, remoteImagesFirst } };
        show = { row, input, remote, linked };
        this.shows.set(showIdentity, show);
      }
      const { remote, input, linked } = show;
      parent = show.row;
      const episodeMeta = episode === undefined || !external ? {} : await this.resolver.episode(mergeMetadata(remote, input), local, season, episode, lookup);
      const named = stem(candidate.path);
      const episodeArt = await this.art(root, [named + '-thumb.jpg', named + '-thumb.png', named + '.jpg', named + '.png']);
      row = { identity, kind: extra ? 'extra' : 'episode', title: extra ? filename : (embeddedTitles && tags.title?.trim()) || numbers.title || `Episodio ${episode ?? ''}`.trim(), season, episode,
        meta: { ...combine(episodeMeta, local, linked), season, episode, artFile: episodeArt, thumbnailFrame: true, album: seasonMeta.title, remoteImagesFirst, ...extra } };
    } else if (type === 'movie') {
      const yearMatch = filename.match(/(?:^|\s)[(\[]?((?:19|20)\d{2})[)\]]?(?:\s|$)/);
      const edition = /\{edition-([^}]+)\}/i.exec(candidate.path)?.[1]?.trim().slice(0, 100);
      const untagged = filename.replace(/\s*\{edition-[^}]+\}/i, '').trim();
      const title = (embeddedTitles && tags.title?.trim()) || (yearMatch ? filename.slice(0, yearMatch.index).trim() || untagged : untagged);
      const linked = await this.linked(identity);
      const input = { title, year: yearMatch ? Number(yearMatch[1]) : undefined, edition, ...local, ...(linked ? { tmdbId: linked } : {}) };
      const named = stem(candidate.path);
      const [{ remote, artwork }, localFiles] = await Promise.all([extra ? { remote: {}, artwork: {} } : collection('movie', input), this.imageFiles(root, folder, named)]);
      const artFile = localFiles.artFile ?? await this.art(root, [named + '.jpg']);
      row = { identity, kind: extra ? 'extra' : 'movie', title, meta: { ...combine(remote, input, linked), ...artwork, ...localFiles, artFile, remoteImagesFirst, thumbnailFrame: true, ...extra } };
    } else if (type === 'music') {
      const album = tags.album || (folder === '.' ? this.library.name : basename(folder));
      const originalArtist = tags.artist || tags.album_artist || '';
      const artist = (this.preferences.multiArtists && tags.artists?.trim()) || originalArtist;
      const albumArtist = tags.album_artist || originalArtist;
      const related = external && this.preferences.musicbrainz ? await this.optional(candidate.path, () => this.providers.music(albumArtist, album, musicbrainzContact)) : {};
      const artFile = await this.art(root, ['cover.jpg', 'folder.jpg', 'cover.png'].map(name => join(folder, name)));
      const year = Number((tags.date ?? tags.year)?.slice(0, 4)) || undefined;
      const genres = tags.genre ? [...this.preferences.genreSeparators].reduce((values, separator) =>
        values.flatMap(value => value.split(separator)), [tags.genre]).map(value => value.trim()).filter(Boolean) : undefined;
      const details = { ...related, ...(year ? { year } : {}), artist: albumArtist, album, artFile, genres };
      parent = { identity: 'album:' + root.id + '/' + folder + '/' + album.toLowerCase() + '/' + albumArtist.toLowerCase(), kind: 'album', title: album, meta: details };
      row = { identity, kind: 'track', title: tags.title || filename,
        meta: { ...details, ...local, artist, track: Number(tags.track?.split('/')[0]) || undefined } };
    } else {
      const title = folder === '.' ? this.library.name : basename(folder);
      parent = { identity: 'gallery:' + root.id + '/' + folder, kind: 'gallery', title, meta: {} };
      row = { identity, kind: 'photo', title: filename, meta: { ...photo, year: Number(photo.date?.slice(0, 4)) || undefined } };
    }

    this.signal.throwIfAborted();
    const collectionId = await this.ctx.db.$transaction(async tx => {
      const existingShow = parent?.kind === 'show' && this.showIds.get(parent.identity);
      const parentId = existingShow || (parent && (await persist(tx, this.library.id, parent)).id);
      const media = await persist(tx, this.library.id, row, parentId, old?.mediaId);
      const data = { mediaId: media.id, size: BigInt(candidate.size), modifiedMs: candidate.modifiedMs,
        mime, duration, technical: { ...technical, tags } as unknown as Prisma.InputJsonObject };
      if (!identical || old?.mediaId !== media.id) {
        await tx.mediaFile.upsert({ where: { rootId_relativePath: { rootId: root.id, relativePath: candidate.path } },
          create: { ...data, rootId: root.id, relativePath: candidate.path }, update: data });
      }
      return parentId;
    });
    if (parent?.kind === 'show' && collectionId) this.showIds.set(parent.identity, collectionId);
  }
}
