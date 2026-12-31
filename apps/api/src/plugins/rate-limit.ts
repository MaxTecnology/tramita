import fp from 'fastify-plugin'
import rateLimit from '@fastify/rate-limit'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { verifyAccessToken } from '@/lib/jwt'
import { redis } from '@/lib/redis'
import { AppError } from '@/errors/AppError'

// Budgets per minute. Signed in: per person (an office shares one public IP — a per-IP budget would
// throttle a whole team in normal use). Not signed in (login, sign-up, forged tokens): per IP and
// tighter, against brute force. The E2E suite raises both (every spec runs from 127.0.0.1).
function budget(name: 'RATE_LIMIT_MAX' | 'RATE_LIMIT_USER_MAX' | 'RATE_LIMIT_IMPORT_FACTOR' | 'RATE_LIMIT_LOGIN_IP_MAX', fallback: number): number {
  const raw = process.env[name]
  const value = raw ? Number(raw) : fallback
  if (!Number.isInteger(value) || value <= 0) throw new Error(`${name} inválido: ${raw}`)
  return value
}

// The person behind a valid access token; anything else (no token, expired, forged) is anonymous
function signedInUser(request: FastifyRequest): string | null {
  const auth = request.headers.authorization
  if (!auth?.startsWith('Bearer ')) return null
  try {
    return verifyAccessToken(auth.slice(7)).sub
  } catch {
    return null
  }
}

// Spreadsheet import budgets are per office and per hour (an upload costs a parse in an isolated
// thread): admins and managers of one office share them. Other roles cannot use these routes, so they
// count per person — a stray token never spends the office budget. Checked before verifyJWT runs, so
// the token is read here. RATE_LIMIT_IMPORT_FACTOR raises them for the E2E suite.
// `officeRoles`: who can use the route, when it is not both.
const IMPORT_ROLES = ['ORG_ADMIN', 'ORG_MANAGER']

export function importRateLimitKey(request: Pick<FastifyRequest, 'headers' | 'ip'>, tag: string, officeRoles: string[] = IMPORT_ROLES): string {
  const auth = request.headers.authorization
  if (auth?.startsWith('Bearer ')) {
    try {
      const payload = verifyAccessToken(auth.slice(7))
      if (officeRoles.includes(payload.role) && payload.organizationId) return `org:${payload.organizationId}:${tag}`
      return `user:${payload.sub}:${tag}`
    } catch {
      // forged or expired: counted by IP like any anonymous request
    }
  }
  return `ip:${request.ip}:${tag}`
}

// These routes cost the most (a parse in its own thread, a batch of messages): with Redis down they are
// refused instead of running unlimited (the other routes still let requests through)
export function organizationRateLimit(max: number, timeWindow: string, tag: string, officeRoles?: string[]) {
  const factor = budget('RATE_LIMIT_IMPORT_FACTOR', 1)
  return {
    max: max * factor,
    timeWindow,
    keyGenerator: (request: FastifyRequest) => importRateLimitKey(request, tag, officeRoles),
    skipOnError: false,
  }
}

// Signing in: always by address (a valid token of another account must not open a new budget) and tighter
// than the general one; an office behind one address still signs a whole team in
export function signInRateLimit() {
  return {
    max: budget('RATE_LIMIT_LOGIN_IP_MAX', 30),
    timeWindow: '1 minute',
    keyGenerator: (request: FastifyRequest) => `sign-in:${request.ip}`,
  }
}

// Shown as it is by the screens (the login among them)
function tooManyRequests(ttlMs: number): string {
  const minutes = Math.max(1, Math.ceil(ttlMs / 60_000))
  return `Muitas tentativas seguidas. Espere ${minutes === 1 ? 'um minuto' : `${minutes} minutos`} e tente de novo.`
}

export const REDIS_UNAVAILABLE = 'O sistema está ocupado agora. Tente de novo em instantes.'

// ioredis gives up on a command after maxRetriesPerRequest when Redis cannot be reached
export function isRedisUnavailable(err: unknown): boolean {
  return err instanceof Error && err.name === 'MaxRetriesPerRequestError'
}

export default fp(async function (app: FastifyInstance) {
  const perIp = budget('RATE_LIMIT_MAX', 100)
  const perUser = budget('RATE_LIMIT_USER_MAX', 300)
  await app.register(rateLimit, {
    // Shared counters: the limit holds with more than one API replica; Redis down → requests pass
    redis,
    skipOnError: true,
    timeWindow: '1 minute',
    errorResponseBuilder: (_request, { ttl }) => new AppError(429, tooManyRequests(ttl)),
    // CORS preflights carry no work and would halve the real budget
    allowList: (request) => request.method === 'OPTIONS',
    keyGenerator: (request) => {
      const user = signedInUser(request)
      return user ? `user:${user}` : `ip:${request.ip}`
    },
    max: (_request, key) => (key.startsWith('user:') ? perUser : perIp),
  })
})
