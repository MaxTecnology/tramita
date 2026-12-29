import { prisma } from '@/lib/prisma'
import { AppError } from '@/errors/AppError'
import type { Db } from './client-coverage'

export const CLIENT_DEACTIVATED = 'Cliente desativado. Reative para enviar.'

// Deactivated = closed: the client only reads what they already had. Whatever would reach the client
// (document, question, new work) is refused, so nobody in the office believes that it was received.
// Closing what was open (finish, disregard, cancel, accept) never asks this.
export async function assertClientActive(clientId: string, db: Db = prisma): Promise<void> {
  const client = await db.client.findUniqueOrThrow({ where: { id: clientId }, select: { isActive: true } })
  if (!client.isActive) throw new AppError(409, CLIENT_DEACTIVATED)
}
