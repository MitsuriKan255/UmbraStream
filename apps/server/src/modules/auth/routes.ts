import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { Prisma } from '@prisma/client';
import bcrypt from 'bcryptjs';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { audit, HttpError, publicUser, user, type Context } from '../../context.js';

export const username = z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9_.-]{2,39}$/, 'Usa de 3 a 40 letras, números, puntos, guiones o guiones bajos.');
export const password = z.string().min(10, 'Usa al menos 10 caracteres.').refine(v => Buffer.byteLength(v) <= 72, 'La contraseña supera 72 bytes.');
export const displayName = z.string().trim().min(1).max(80);
const maxAge = 60 * 60 * 24 * 14;
const cookie = 'nova_session';
const dummyHash = '$2b$12$R9h/cIPz0gi.URNNX3kh2OPST9/PgBkqquzi.Ss7KIUgO2t0jWMUW';

export function digest(ctx: Context, value: string) {
  return createHmac('sha256', ctx.config.SESSION_SECRET).update(value).digest('hex');
}

async function issue(ctx: Context, request: FastifyRequest, reply: FastifyReply, userId: string) {
  const token = randomBytes(32).toString('base64url');
  await ctx.db.$transaction([
    ctx.db.session.deleteMany({ where: { OR: [
      { expiresAt: { lte: new Date() } }, ...(request.sessionHash ? [{ tokenHash: request.sessionHash }] : [])
    ] } }),
    ctx.db.session.create({ data: { tokenHash: digest(ctx, token), userId, expiresAt: new Date(Date.now() + maxAge * 1000) } })
  ]);
  reply.setCookie(cookie, token, { httpOnly: true, secure: ctx.config.SECURE_COOKIES, sameSite: 'strict', path: '/', maxAge });
}

export function authRoutes(app: FastifyInstance, ctx: Context) {
  app.decorateRequest('account', null);
  app.decorateRequest('sessionHash', null);
  app.addHook('onRequest', async request => {
    if (!request.url.startsWith('/api/')) return;
    if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method)) {
      const origin = request.headers.origin;
      const trusted = ctx.config.PUBLIC_ORIGIN || `${request.protocol}://${request.host}`;
      if (request.headers['sec-fetch-site'] === 'cross-site' || (origin && origin !== trusted)) {
        throw new HttpError(403, 'El origen de la solicitud no está permitido.');
      }
    }
    const token = request.cookies[cookie];
    if (token && /^[\w-]{43}$/.test(token)) {
      const tokenHash = digest(ctx, token);
      const session = await ctx.db.session.findUnique({
        where: { tokenHash }, select: { expiresAt: true, user: { select: publicUser } }
      });
      if (session?.user.active && session.expiresAt > new Date()) {
        request.account = session.user;
        request.sessionHash = tokenHash;
      }
    }
  });

  app.get('/api/setup', async () => ({
    required: !await ctx.db.installation.findUnique({ where: { id: 1 } }),
    tokenRequired: Boolean(ctx.config.SETUP_TOKEN)
  }));
  const throttle = { config: { rateLimit: { max: 12, timeWindow: '1 minute' } } };
  app.post('/api/setup', throttle, async (request, reply) => {
    const body = z.object({ username, password, name: displayName, token: z.string().max(300).optional() }).strict().parse(request.body);
    const configured = ctx.config.SETUP_TOKEN;
    if (configured) {
      if (!timingSafeEqual(Buffer.from(digest(ctx, configured)), Buffer.from(digest(ctx, body.token ?? '')))) {
        throw new HttpError(403, 'El código de instalación no es válido.');
      }
    } else if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(request.ip) ||
      !['localhost', '127.0.0.1', '[::1]'].includes(request.hostname)) {
      throw new HttpError(403, 'Configura SETUP_TOKEN para instalar desde otro equipo.');
    }
    if (await ctx.db.installation.findUnique({ where: { id: 1 } })) throw new HttpError(409, 'UmbraStream ya está configurado.');
    const passwordHash = await bcrypt.hash(body.password, 12);
    let account;
    try {
      account = await ctx.db.$transaction(async tx => {
        await tx.installation.create({ data: { id: 1 } });
        return tx.user.create({ data: { name: body.name, username: body.username, passwordHash, role: 'admin' }, select: publicUser });
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new HttpError(409, 'UmbraStream ya está configurado.');
      throw error;
    }
    await issue(ctx, request, reply, account.id);
    await audit(ctx, account.username, 'setup', 'Administrador inicial creado.');
    return reply.code(201).send(account);
  });
  app.post('/api/auth/login', throttle, async (request, reply) => {
    const body = z.object({ username, password: z.string().max(72).refine(v => Buffer.byteLength(v) <= 72) }).strict().parse(request.body);
    const account = await ctx.db.user.findUnique({ where: { username: body.username }, select: { ...publicUser, passwordHash: true } });
    const valid = await bcrypt.compare(body.password, account?.passwordHash ?? dummyHash);
    if (!valid || !account?.active) throw new HttpError(401, 'Usuario o contraseña incorrectos.');
    await issue(ctx, request, reply, account.id);
    const { passwordHash: _, ...safe } = account;
    return safe;
  });
  app.get('/api/auth/me', async request => user(request));
  app.put('/api/auth/password', throttle, async (request, reply) => {
    const account = user(request);
    const { current, next } = z.object({ current: z.string().min(1).max(72).refine(v => Buffer.byteLength(v) <= 72),
      next: password }).strict().parse(request.body);
    const stored = await ctx.db.user.findUniqueOrThrow({ where: { id: account.id }, select: { passwordHash: true } });
    if (!await bcrypt.compare(current, stored.passwordHash)) throw new HttpError(400, 'La contraseña actual no coincide.');
    const passwordHash = await bcrypt.hash(next, 12);
    await ctx.db.$transaction(async tx => {
      const updated = await tx.user.updateMany({ where: { id: account.id, passwordHash: stored.passwordHash, active: true }, data: { passwordHash } });
      if (!updated.count) throw new HttpError(409, 'La contraseña ha cambiado. Vuelve a intentarlo.');
      await tx.session.deleteMany({ where: { userId: account.id, tokenHash: { not: request.sessionHash! } } });
    });
    await audit(ctx, account.username, 'user.password', 'Se cambió la contraseña de la cuenta.');
    return reply.code(204).send();
  });
  app.post('/api/auth/logout', async (request, reply) => {
    user(request);
    if (request.sessionHash) await ctx.db.session.deleteMany({ where: { tokenHash: request.sessionHash } });
    return reply.clearCookie(cookie, { path: '/' }).code(204).send();
  });
}
