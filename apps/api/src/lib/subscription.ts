import { prisma } from '@/lib/prisma'

// Same rule as checkSubscription, for work that runs outside a request: suspended, cancelled or a
// grace period that ran out stop the writes
export async function subscriptionStopped(organizationId: string): Promise<boolean> {
  const org = await prisma.organization.findUnique({ where: { id: organizationId }, select: { subscriptionStatus: true, gracePeriodEndsAt: true } })
  if (!org) return true
  if (org.subscriptionStatus === 'SUSPENDED' || org.subscriptionStatus === 'CANCELLED') return true
  return org.subscriptionStatus === 'GRACE_PERIOD' && !!org.gracePeriodEndsAt && org.gracePeriodEndsAt < new Date()
}
