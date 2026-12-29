// apps/api/src/modules/client-users/client-access.ts
import { prisma } from '@/lib/prisma'

export interface ClientAccessScope {
  clientIds: string[]
  departmentIdsByClient: Map<string, Set<string>>
}

export interface ClientReadScope extends ClientAccessScope {
  // Companies the office deactivated: their history is still read, nothing in them changes
  closedClientIds: Set<string>
}

// What the person may CHANGE, and the default for any new route: only companies in use. A deactivated
// company is refused as if it did not exist; reactivation opens it again.
export async function getClientAccessScope(clientUserId: string): Promise<ClientAccessScope> {
  const { clientIds, departmentIdsByClient, closedClientIds } = await getClientReadScope(clientUserId)
  return {
    clientIds: clientIds.filter((id) => !closedClientIds.has(id)),
    departmentIdsByClient: new Map([...departmentIdsByClient].filter(([id]) => !closedClientIds.has(id))),
  }
}

// What the person may READ: also the history of a deactivated company they still have access to.
// Never use it in a route that writes. A deactivated person reads nothing.
export async function getClientReadScope(clientUserId: string): Promise<ClientReadScope> {
  const accesses = await prisma.clientUserAccess.findMany({
    where: { clientUserId, clientUser: { isActive: true } },
    select: { clientId: true, departmentId: true, client: { select: { isActive: true } } },
    orderBy: { clientId: 'asc' },
  })

  const departmentIdsByClient = new Map<string, Set<string>>()
  const closedClientIds = new Set<string>()
  for (const a of accesses) {
    if (!departmentIdsByClient.has(a.clientId)) departmentIdsByClient.set(a.clientId, new Set())
    departmentIdsByClient.get(a.clientId)!.add(a.departmentId)
    if (!a.client.isActive) closedClientIds.add(a.clientId)
  }

  return { clientIds: [...departmentIdsByClient.keys()], departmentIdsByClient, closedClientIds }
}

// For checks shared by routes that read and routes that write: who only reads says so
export type ClientAccessMode = 'read' | 'write'

export function clientScopeFor(mode: ClientAccessMode, clientUserId: string): Promise<ClientAccessScope> {
  return mode === 'read' ? getClientReadScope(clientUserId) : getClientAccessScope(clientUserId)
}

export function canSeeTask(scope: ClientAccessScope, clientId: string, departmentId: string): boolean {
  return scope.departmentIdsByClient.get(clientId)?.has(departmentId) ?? false
}
