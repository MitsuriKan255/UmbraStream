import type { Prisma } from '@prisma/client';
import { HttpError } from '../../context.js';

export const relocationPauseKey = (id: string) => 'relocation-pause:' + id;

export async function relocationDeadline(db: Prisma.TransactionClient, id: string) {
  const saved = Number((await db.setting.findUnique({ where: { key: relocationPauseKey(id) } }))?.value);
  return Number.isSafeInteger(saved) && saved > Date.now() ? saved : null;
}

export async function confirmScanAllowed(db: Prisma.TransactionClient, id: string) {
  if (await relocationDeadline(db, id)) throw new HttpError(409, 'El escaneo está en pausa mientras se reubica una carpeta de esta biblioteca.');
}
