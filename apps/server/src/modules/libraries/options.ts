import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { defaultLibraryOptions, metadataSources, imageSources, episodeSources, episodeImageSources } from './option-values.js';

const ordered = <T extends readonly [string, ...string[]]>(sources: T) =>
  z.array(z.enum(sources)).max(sources.length).transform(values => [...new Set(values)]);

export const libraryOptionsSchema = z.object({
  metadataSources: ordered(metadataSources).nullable().optional(),
  imageSources: ordered(imageSources).nullable().optional(),
  episodeSources: ordered(episodeSources).nullable().optional(),
  episodeImageSources: ordered(episodeImageSources).nullable().optional(),
  metadataPriority: z.enum(['inherit', 'local', 'provider']).optional(),
  artworkPriority: z.enum(['inherit', 'local', 'provider']).optional(),
  readNfo: z.boolean().optional(),
  interval: z.number().int().min(-1).max(10080).optional(),
  watch: z.boolean().optional(),
  merge: z.boolean().optional(),
  embeddedTitles: z.boolean().optional(),
  embeddedEpisodes: z.boolean().optional(),
  specialsName: z.string().trim().min(1).max(60).optional(),
  musicbrainz: z.boolean().optional(),
  multiArtists: z.boolean().optional(),
  embeddedCover: z.boolean().optional(),
  frameFallback: z.boolean().optional(),
  genreSeparators: z.string().max(15).optional()
}).strict();

export const libraryOptionPrefix = 'library.options.';
export const libraryOptionKey = (id: string) => libraryOptionPrefix + id;

export function libraryOptions(value?: string | null) {
  try {
    return { ...defaultLibraryOptions, ...libraryOptionsSchema.parse(JSON.parse(value ?? '{}')) };
  } catch {
    return { ...defaultLibraryOptions };
  }
}

export async function readLibraryOptions(db: Pick<Prisma.TransactionClient, 'setting'>, id: string) {
  return libraryOptions((await db.setting.findUnique({ where: { key: libraryOptionKey(id) } }))?.value);
}
