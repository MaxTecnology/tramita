import type { Prisma } from '@prisma/client'

// Contacts who never got an invite: active, no password, no INVITE link ever delivered (an unused
// invite is never purged, so "invited and not accepted" keeps its link; one whose e-mail and WhatsApp
// both failed counts as not invited) and following at least one active client. Whoever was invited
// before stays with the individual resend.
export function neverInvitedWhere(organizationId: string, importId?: string): Prisma.ClientUserWhereInput {
  return {
    organizationId,
    isActive: true,
    passwordSetAt: null,
    passwordLinks: { none: { kind: 'INVITE', deliveredAt: { not: null } } },
    accesses: { some: { client: { isActive: true, ...(importId && { importRows: { some: { importId } } }) } } },
  }
}
