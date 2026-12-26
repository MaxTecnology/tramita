import type { NotificationConfig } from '@prisma/client'
import { prisma } from '@/lib/prisma'

// The office's notice settings, created with the defaults the first time they are needed: without the
// row, a new office's notices would be dropped and its settings screen would open empty.
// `skipDuplicates` (ON CONFLICT DO NOTHING) because two first uses at once can collide inside an upsert.
export async function ensureNotificationConfig(organizationId: string): Promise<NotificationConfig> {
  const saved = await prisma.notificationConfig.findUnique({ where: { organizationId } })
  if (saved) return saved
  await prisma.notificationConfig.createMany({ data: [{ organizationId }], skipDuplicates: true })
  return prisma.notificationConfig.findUniqueOrThrow({ where: { organizationId } })
}
