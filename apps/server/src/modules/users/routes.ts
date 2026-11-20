import bcrypt from 'bcryptjs';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { admin, audit, HttpError, id, paramsId, publicUser, role, type Context } from '../../context.js';
import { displayName, password, username } from '../auth/routes.js';
import { seriesTrackPrefix } from './series-tracks.js';
import { avatarKey, preferenceKey } from './preferences.js';

const schema = z.object({ username, name: displayName, password, role, active: z.boolean(), libraries: z.array(id).max(200) }).strict();
const selection = { ...publicUser, createdAt: true, grants: { select: { libraryId: true } } } as const;

async function validateLibraries(ctx: Context, ids: string[]) {
  const unique = [...new Set(ids)];
  if (unique.length && await ctx.db.library.count({ where: { id: { in: unique } } }) !== unique.length) {
    throw new HttpError(400, 'Alguna de las bibliotecas seleccionadas ya no existe.');
  }
  return unique;
}

export function userRoutes(app: FastifyInstance, ctx: Context) {
  app.get('/api/users', async request => {
    admin(request);
    return ctx.db.user.findMany({ select: selection, orderBy: { username: 'asc' } });
  });

  app.post('/api/users', async (request, reply) => {
    const actor = admin(request);
    const { password: secret, libraries, ...body } = schema.parse(request.body);
    const allowed = await validateLibraries(ctx, libraries);
    const account = await ctx.db.user.create({
      data: { ...body, passwordHash: await bcrypt.hash(secret, 12), grants: { create: allowed.map(libraryId => ({ libraryId })) } },
      select: selection
    });
    await audit(ctx, actor.username, 'user.create', account.username);
    return reply.code(201).send(account);
  });

  app.patch('/api/users/:id', async request => {
    const actor = admin(request);
    const { id: userId } = paramsId.parse(request.params);
    const { password: secret, libraries, ...body } = schema.partial().parse(request.body);
    if (actor.id === userId && (body.role && body.role !== 'admin' || body.active === false)) {
      throw new HttpError(400, 'Conserva tu cuenta de administrador activa.');
    }
    const allowed = libraries && await validateLibraries(ctx, libraries);
    const passwordHash = secret && await bcrypt.hash(secret, 12);
    const account = await ctx.db.$transaction(async tx => {
      if (passwordHash || body.active === false) await tx.session.deleteMany({ where: { userId } });
      if (allowed) await tx.libraryGrant.deleteMany({ where: { userId } });
      return tx.user.update({
        where: { id: userId }, select: selection,
        data: { ...body, ...(passwordHash ? { passwordHash } : {}), ...(allowed ? { grants: { create: allowed.map(libraryId => ({ libraryId })) } } : {}) }
      });
    });
    await audit(ctx, actor.username, 'user.update', account.username);
    return account;
  });

  app.delete('/api/users/:id', async (request, reply) => {
    const actor = admin(request);
    const { id: userId } = paramsId.parse(request.params);
    if (actor.id === userId) throw new HttpError(400, 'Tu cuenta activa debe conservarse.');
    await ctx.db.$transaction(async tx => {
      const caller = await tx.user.findFirst({ where: { id: actor.id, role: 'admin', active: true } });
      if (!caller) throw new HttpError(403, 'Se requiere acceso de administrador.');
      const removed = await tx.user.delete({ where: { id: userId } });
      await tx.setting.deleteMany({ where: { OR: [{ key: { in: [avatarKey(userId), preferenceKey(userId)] } }, { key: { startsWith: seriesTrackPrefix(userId) } }] } });
      await tx.auditLog.create({ data: { actor: actor.username, action: 'user.delete', message: removed.username } });
    });
    return reply.code(204).send();
  });
}
