import { stat } from 'node:fs/promises';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { HttpError, user, type Context } from '../../context.js';
import { accessible, visible } from '../media/catalog.js';

const lastRead = (id: string) => 'notifications-read:' + id;
const followKey = (userId: string, mediaId = '') => 'follow:' + userId + ':' + mediaId;

export function notificationRoutes(app: FastifyInstance, ctx: Context) {
  let libraryCheck: { until: number; result: Promise<{ id: string; title: string; href: string; at: number }[]> } | undefined;
  async function unavailable() {
    const roots = await ctx.db.libraryRoot.findMany({ select: { id: true, path: true, library: { select: { name: true } } }, take: 100 });
    const checks = await Promise.all(roots.map(root => new Promise<boolean>(resolve => {
      const timer = setTimeout(() => resolve(false), 1200);
      void stat(root.path).then(info => resolve(info.isDirectory()), () => resolve(false)).finally(() => clearTimeout(timer));
    })));
    return roots.flatMap((root, index) => checks[index] ? [] : [{ id: root.id, title: root.library.name + ' · carpeta sin conexión', href: '/admin/bibliotecas', at: 0 }]);
  }
  app.get('/api/me/follows/:id', async request => {
    const account = user(request);
    const { id } = z.object({ id: z.uuid() }).parse(request.params);
    await accessible(ctx, account, id);
    return { following: Boolean(await ctx.db.setting.findUnique({ where: { key: followKey(account.id, id) }, select: { key: true } })) };
  });
  app.put('/api/me/follows/:id', async request => {
    const account = user(request);
    const { id } = z.object({ id: z.uuid() }).parse(request.params);
    const { following } = z.object({ following: z.boolean() }).strict().parse(request.body);
    if ((await accessible(ctx, account, id)).kind !== 'show') throw new HttpError(400, 'Elige una serie para seguirla.');
    const key = followKey(account.id, id);
    if (following) {
      const value = String(Date.now());
      await ctx.db.setting.upsert({ where: { key }, create: { key, value }, update: {} });
    } else await ctx.db.setting.deleteMany({ where: { key } });
    return { following };
  });
  app.put('/api/me/notifications/read', async (request, reply) => {
    const account = user(request);
    const key = lastRead(account.id);
    const value = String(Date.now());
    await ctx.db.setting.upsert({ where: { key }, create: { key, value }, update: { value } });
    return reply.code(204).send();
  });
  app.get('/api/me/notifications', async request => {
    const account = user(request);
    const cutoff = new Date(Date.now() - 30 * 86400_000);
    const prefix = followKey(account.id);
    const [subscriptions, read] = await Promise.all([
      ctx.db.setting.findMany({ where: { key: { startsWith: prefix } }, take: 500 }),
      ctx.db.setting.findUnique({ where: { key: lastRead(account.id) } })
    ]);
    const since = new Map(subscriptions.map(row => [row.key.slice(prefix.length), Number(row.value)]));
    const episodes = since.size ? await ctx.db.media.findMany({ where: { ...visible(account), kind: 'episode',
      parentId: { in: [...since.keys()] }, createdAt: { gte: cutoff }, files: { some: {} } },
      select: { id: true, title: true, parentId: true, parent: { select: { title: true } }, createdAt: true },
      orderBy: { createdAt: 'desc' }, take: 80 }) : [];
    const alerts = episodes.filter(item => item.createdAt.getTime() >= (since.get(item.parentId ?? '') ?? Infinity))
      .map(item => ({ id: item.id, title: (item.parent?.title ? item.parent.title + ' · ' : '') + item.title, href: '/media/' + item.id, at: item.createdAt.getTime() }));
    if (account.role === 'admin') {
      if (!libraryCheck || libraryCheck.until < Date.now()) libraryCheck = { until: Date.now() + 30000, result: unavailable() };
      const [jobs, offline] = await Promise.all([ctx.db.scanJob.findMany({ where: { status: { in: ['failed', 'completed_with_errors'] },
        createdAt: { gte: cutoff } }, orderBy: { createdAt: 'desc' }, take: 20, include: { library: { select: { name: true } } } }), libraryCheck.result]);
      alerts.push(...jobs.map(job => ({ id: job.id, title: job.library.name + ' · incidencia de escaneo', href: '/admin/tareas?job=' + job.id, at: (job.finishedAt ?? job.createdAt).getTime() })), ...offline);
    }
    return alerts.sort((a, b) => b.at - a.at).slice(0, 50).map(item => ({ ...item, unread: item.at > Number(read?.value ?? '0') }));
  });
}
