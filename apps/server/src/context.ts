import type { PrismaClient } from '@prisma/client';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Config } from './config.js';

export const role = z.enum(['admin', 'user', 'guest']);
export const libraryKind = z.enum(['movie', 'show', 'music', 'photo']);
export const id = z.uuid();
export const paramsId = z.object({ id });
export const publicUser = { id: true, name: true, username: true, role: true, active: true } as const;
export type User = { id: string; username: string; name: string; role: string; active: boolean };
export type Context = { db: PrismaClient; config: Config };

export class HttpError extends Error {
  constructor(public statusCode: number, message: string) { super(message); }
}

export function user(request: FastifyRequest): User {
  if (!request.account) throw new HttpError(401, 'Inicia sesión para continuar.');
  return request.account;
}

export function admin(request: FastifyRequest) {
  const account = user(request);
  if (account.role !== 'admin') throw new HttpError(403, 'Se requiere acceso de administrador.');
  return account;
}

export function libraryAccess(account: User) {
  return account.role === 'admin' || account.role === 'user' ? {} : { grants: { some: { userId: account.id } } };
}

export async function audit(ctx: Context, actor: string | null, action: string, message: string) {
  await ctx.db.auditLog.create({ data: { actor, action, message } });
}

declare module 'fastify' {
  interface FastifyRequest {
    account: User | null;
    sessionHash: string | null;
  }
}
