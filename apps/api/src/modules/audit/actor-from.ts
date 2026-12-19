import type { FastifyRequest } from 'fastify'
import type { Actor } from '@/modules/tasks/tasks.service'

// The header is client-controlled and lands in audit rows that are never deleted: keep it bounded
export const USER_AGENT_MAX = 512

// Who is acting, as the audit trail records it: role at the time, IP and browser.
export function actorFrom(request: FastifyRequest): Actor {
  const userAgent = request.headers['user-agent']
  return {
    id: request.user.sub,
    type: 'user',
    role: request.user.role,
    ip: request.ip,
    userAgent: typeof userAgent === 'string' ? userAgent.slice(0, USER_AGENT_MAX) : null,
  }
}
