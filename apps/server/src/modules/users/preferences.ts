import sharp from 'sharp';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { HttpError, publicUser, user, type Context } from '../../context.js';
import { accessible } from '../media/catalog.js';
import { displayName } from '../auth/routes.js';

const previousHomeOrder = 'resume,nextUp,libraries,recent,recommended';
const homeLayoutVersion = 3;
const sections = z.enum(['resume', 'listening', 'nextUp', 'recentEpisodes', 'libraries', 'recent', 'recommended']);
const languages = z.enum(['auto', 'es', 'en', 'ja', 'fr', 'it', 'de', 'pt', 'ko', 'zh']);
const shelf = z.object({
  id: z.string().regex(/^[a-f0-9]{16}$/), name: z.string().trim().min(1).max(60),
  kind: z.enum(['all','movie','show','episode','special']), library: z.union([z.literal(''), z.uuid()]),
  genre: z.string().trim().max(80), unwatched: z.boolean(), uhd: z.boolean(), order: z.enum(['recent','title','rating'])
}).strict();
export type SavedShelf = z.infer<typeof shelf>;

const preferences = z.object({
  savedShelves: z.array(shelf).max(8).refine(rows => new Set(rows.map(row => row.id)).size === rows.length).default([]),
  theme: z.enum(['oled', 'blue', 'graphite', 'forest', 'plum', 'copper', 'petrol']).default('oled'),
  density: z.enum(['normal', 'compact']).default('normal'),
  motion: z.enum(['system', 'reduced']).default('system'),
  backdrops: z.boolean().default(true),
  pageSize: z.number().int().min(1).max(1000).default(24),
  featured: z.boolean().default(true),
  hideWatched: z.boolean().default(false),
  homeSections: z.array(sections).max(sections.options.length).refine(value => new Set(value).size === value.length)
    .default(['libraries', 'resume', 'listening', 'nextUp', 'recent']),
  homeLibraryOrder: z.array(z.uuid()).max(250).default([]),
  hiddenResume: z.array(z.uuid()).max(250).default([]),
  dismissedRecommendations: z.array(z.uuid()).max(250).default([]),
  nextUpDays: z.number().int().min(0).max(3650).default(0),
  audioLanguage: languages.default('auto'),
  preferDefaultAudio: z.boolean().default(false),
  rememberTracks: z.enum(['device', 'always', 'never']).default('device'),
  codec: z.enum(['auto', 'h264', 'hevc', 'av1']).default('auto'),
  maxResolution: z.union([z.literal('auto'), z.literal(480), z.literal(720), z.literal(1080), z.literal(1440), z.literal(2160)]).default('auto'),
  networkProfile: z.enum(['auto', 'home', 'remote']).default('auto'),
  remoteResolution: z.union([z.literal('auto'), z.literal(480), z.literal(720), z.literal(1080), z.literal(1440), z.literal(2160)]).default(1080),
  homeBitrate: z.number().min(0).max(80).default(0), remoteBitrate: z.number().min(0).max(80).default(0),
  hdrMode: z.enum(['auto', 'preserve', 'sdr']).default('auto'),
  audioMode: z.enum(['stereo', 'surround', 'dialog']).default('stereo'),
  skipIntro: z.enum(['button', 'auto', 'off']).default('button'),
  skipRecap: z.enum(['button', 'auto', 'off']).default('button'),
  skipCredits: z.enum(['button', 'auto', 'off']).default('button'),
  autoplay: z.boolean().default(false),
  nextInfo: z.boolean().default(true),
  subtitleMode: z.enum(['manual', 'preferred', 'always']).default('manual'),
  subtitleLanguage: languages.default('auto'),
  subtitleSize: z.enum(['small', 'normal', 'large']).default('normal'),
  subtitleColor: z.enum(['white', 'yellow']).default('white'),
  subtitleBackground: z.boolean().default(true),
  rewind: z.number().int().min(5).max(120).default(10),
  forward: z.number().int().min(5).max(120).default(10),
  keyboard: z.boolean().default(true),
  doubleTap: z.boolean().default(true)
}).strict();

export const preferenceKey = (id: string) => 'profile:' + id;
export const avatarKey = (id: string) => 'avatar:' + id;

function decode(value?: string) {
  try {
    const { homeLayoutVersion: storedLayout, ...input } = JSON.parse(value ?? '{}');
    const options = preferences.parse(input);
    if (storedLayout === homeLayoutVersion) return options;
    const defaultOrder = preferences.shape.homeSections.parse(undefined);
    const oldDefault = storedLayout !== 2 && options.homeSections.filter(section => section !== 'recentEpisodes').join(',') === previousHomeOrder;
    if (oldDefault || options.homeSections.join(',') === defaultOrder.join(',')) {
      return { ...options, homeSections: defaultOrder, featured: true };
    }
    return options;
  } catch { return preferences.parse({}); }
}

export async function readPreferences(ctx: Context, id: string) {
  return decode((await ctx.db.setting.findUnique({ where: { key: preferenceKey(id) } }))?.value);
}

export function preferencesRoutes(app: FastifyInstance, ctx: Context) {
  app.get('/api/me/preferences', async request => {
    const { id } = user(request);
    const [options, avatar] = await Promise.all([readPreferences(ctx, id),
      ctx.db.setting.findUnique({ where: { key: avatarKey(id) }, select: { value: true } })]);
    return { options, avatar: avatar?.value ?? null };
  });

  app.patch('/api/me/preferences', async request => {
    const { id } = user(request);
    const key = preferenceKey(id);
    const parsed = preferences.partial().parse(request.body);
    const changes = Object.fromEntries(Object.entries(parsed).filter(([field]) => Object.hasOwn(request.body as object, field)));
    return ctx.db.$transaction(async tx => {
      const options = { ...decode((await tx.setting.findUnique({ where: { key } }))?.value), ...changes };
      const value = JSON.stringify({ ...options, homeLayoutVersion });
      await tx.setting.upsert({ where: { key }, create: { key, value }, update: { value } });
      return options;
    });
  });

  app.put('/api/me/home/:action/:id', async (request, reply) => {
    const account = user(request);
    const { id, action } = z.object({ id: z.uuid(), action: z.enum(['hidden', 'dismiss']) }).parse(request.params);
    const item = await accessible(ctx, account, id);
    const hideId = action === 'hidden' && item.kind === 'episode' && item.parentId ? item.parentId : item.id;
    const field = action === 'hidden' ? 'hiddenResume' : 'dismissedRecommendations';
    const key = preferenceKey(account.id);
    await ctx.db.$transaction(async tx => {
      const options = decode((await tx.setting.findUnique({ where: { key } }))?.value);
      const value = JSON.stringify({ ...options, homeLayoutVersion, [field]: [hideId, ...options[field].filter(entry => entry !== hideId)].slice(0, 250) });
      await tx.setting.upsert({ where: { key }, create: { key, value }, update: { value } });
    });
    return reply.code(204).send();
  });

  app.patch('/api/me/profile', async request => {
    const { id } = user(request);
    const data = z.object({ name: displayName }).strict().parse(request.body);
    return ctx.db.user.update({ where: { id }, data, select: publicUser });
  });

  app.put('/api/me/avatar', { bodyLimit: 2_800_000, config: { rateLimit: { max: 8, timeWindow: '1 minute' } } }, async request => {
    const { id } = user(request);
    const { image } = z.object({ image: z.string().min(1).max(2_796_204).regex(/^[A-Za-z0-9+/]+={0,2}$/) }).strict().parse(request.body);
    const input = sharp(Buffer.from(image, 'base64'), { limitInputPixels: 20_000_000 });
    const metadata = await input.metadata().catch(() => null);
    if (!metadata?.format || !['jpeg', 'png', 'webp', 'heif'].includes(metadata.format)) {
      throw new HttpError(422, 'Selecciona una imagen JPEG, PNG, WebP o AVIF válida.');
    }
    const output = await input.rotate().resize(192, 192, { fit: 'cover' }).webp({ quality: 82 }).toBuffer()
      .catch(() => { throw new HttpError(422, 'No se pudo abrir esa imagen.'); });
    const key = avatarKey(id);
    const value = 'data:image/webp;base64,' + output.toString('base64');
    await ctx.db.setting.upsert({ where: { key }, create: { key, value }, update: { value } });
    return { avatar: value };
  });

  app.delete('/api/me/avatar', async (request, reply) => {
    const { id } = user(request);
    await ctx.db.setting.deleteMany({ where: { key: avatarKey(id) } });
    return reply.code(204).send();
  });
}
