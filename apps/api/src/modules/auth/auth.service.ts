import bcrypt from 'bcryptjs'
import { randomInt } from 'node:crypto'
import { v4 as uuidv4 } from 'uuid'
import { prisma } from '@/lib/prisma'
import { redis } from '@/lib/redis'
import { ACCESS_TOKEN_TTL_SECONDS, generateAccessToken } from '@/lib/jwt'
import { AppError } from '@/errors/AppError'
import type { ClientUser, User } from '@prisma/client'
import { offerChoice } from '@/modules/auth/login-choice'
import type { LoginResponse, OfficeChoice, Role } from '@/modules/auth/auth.types'
import type { UpdateProfileBody } from '@/modules/auth/auth.schema'

const REFRESH_TTL_SECONDS = 60 * 60 * 24 * 7 // 7 days
const sessionsKey = (sub: string) => `sessions:${sub}`
// Access tokens (and stream tickets) issued before this moment (ms) are refused: ending the sessions
// also stops the 15-minute token already in hand. Kept a minute longer than a token lives.
const accessCutoffKey = (sub: string) => `access-cutoff:${sub}`
const ACCESS_CUTOFF_TTL_SECONDS = ACCESS_TOKEN_TTL_SECONDS + 60

// Were this person's sessions ended after `issuedAtMs`? (new password, deactivation, new role or e-mail)
export async function sessionsEndedSince(sub: string, issuedAtMs: number): Promise<boolean> {
  const cutoff = await redis.get(accessCutoffKey(sub))
  return cutoff !== null && issuedAtMs < Number(cutoff)
}

// Goes in the same write as a new password, e-mail or role, or a deactivation: refuses the refresh of every
// session opened before it, whatever happens in Redis afterwards
export const sessionsEndNow = { sessionVersion: { increment: 1 } } as const

// Before saving such a change: the access tokens already in hand stop. With Redis down it throws and
// nothing is saved, instead of saving the change and leaving them valid. revokeSessions comes after.
export async function refuseCurrentAccess(sub: string): Promise<void> {
  await redis.set(accessCutoffKey(sub), String(Date.now()), 'EX', ACCESS_CUTOFF_TTL_SECONDS)
}

// What every write of a real password records: someone with passwordSetAt has created a password (no
// invite pending); passwordChangedAt is when the old one stopped
export function passwordWrittenNow() {
  const now = new Date()
  return { passwordSetAt: now, passwordChangedAt: now, ...sessionsEndNow }
}
const PASSWORD_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789!@#$%'

const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz'
const DIGITS = '23456789'
const SPECIALS = '!@#$%'

// Temporary password: always one letter, one digit and one special character (the password rule),
// the rest from the full set, shuffled
export function generateRandomPassword(length = 12): string {
  const pick = (set: string) => set[randomInt(set.length)]
  const chars = [pick(LETTERS), pick(DIGITS), pick(SPECIALS)]
  while (chars.length < length) chars.push(pick(PASSWORD_CHARS))
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1)
    ;[chars[i], chars[j]] = [chars[j], chars[i]]
  }
  return chars.join('')
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 10)
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash)
}

// Failed logins per account (besides the per-IP limit of the rate-limit plugin): after the budget the
// account answers 429 until the window passes; a successful login clears it
const LOGIN_WINDOW_SECONDS = 15 * 60
const loginAttemptsKey = (email: string) => `login-attempts:${email.trim().toLowerCase()}`
function loginBudget(): number {
  const value = Number(process.env.RATE_LIMIT_LOGIN_MAX ?? 10)
  return Number.isInteger(value) && value > 0 ? value : 10
}
export async function clearLoginAttempts(email: string): Promise<void> {
  await redis.del(loginAttemptsKey(email))
}
// Compared when the e-mail does not exist, so the answer takes as long as for a real account
const DUMMY_HASH = bcrypt.hashSync('tramita-dummy-password', 10)

export async function login(email: string, password: string): Promise<LoginResponse> {
  return countingFailures(email, async () => {
    // Before reading anyone: checking the password takes ~100 ms, and it may change meanwhile
    const readAtMs = Date.now()
    const [person] = await peopleWithPassword(email, password, 'first')
    return buildSession(person, readAtMs)
  })
}

// For whoever can ask the person which office to enter: with more than one access under this e-mail and
// password, answers the list instead of a session
export async function loginOrChoose(email: string, password: string): Promise<LoginResponse | OfficeChoice> {
  return countingFailures(email, async () => {
    const readAtMs = Date.now()
    const people = await peopleWithPassword(email, password, 'all')
    return people.length > 1 ? offerChoice(people) : buildSession(people[0], readAtMs)
  })
}

async function countingFailures<T>(email: string, signIn: () => Promise<T>): Promise<T> {
  const attemptsKey = loginAttemptsKey(email)
  if (Number((await redis.get(attemptsKey)) ?? 0) >= loginBudget()) {
    throw new AppError(429, 'Muitas tentativas de login. Tente de novo em alguns minutos.')
  }
  try {
    const result = await signIn()
    await redis.del(attemptsKey)
    return result
  } catch (err) {
    if (err instanceof AppError && err.statusCode === 401) {
      const failures = await redis.incr(attemptsKey)
      if (failures === 1) await redis.expire(attemptsKey, LOGIN_WINDOW_SECONDS)
    }
    throw err
  }
}

type WithOrganization<T> = T & { organization: { name: string } | null }

export const staffSessionPerson = (user: WithOrganization<User>): SessionPerson => ({
  id: user.id, name: user.name, role: user.role as Role, organizationId: user.organizationId,
  orgName: user.organization?.name ?? null, sessionVersion: user.sessionVersion,
})

export const clientSessionPerson = (clientUser: WithOrganization<ClientUser>): SessionPerson => ({
  id: clientUser.id, name: clientUser.name, role: 'CLIENT', organizationId: clientUser.organizationId,
  orgName: clientUser.organization?.name ?? null, sessionVersion: clientUser.sessionVersion,
})

// The active people this e-mail and password open, staff first; nobody → 401
async function peopleWithPassword(email: string, password: string, howMany: 'first' | 'all'): Promise<SessionPerson[]> {
  const people: SessionPerson[] = []
  // Try User table first
  // E-mails are stored in lower case; the comparison ignores case for older rows typed otherwise
  const user = await prisma.user.findFirst({
    where: { email: { equals: email.trim(), mode: 'insensitive' } },
    include: { organization: { select: { name: true } } },
  })
  // A deactivated staff member keeps the row (history, authorship) but never signs in again
  if (user && (await verifyPassword(password, user.passwordHash)) && user.isActive) {
    people.push(staffSessionPerson(user))
    if (howMany === 'first') return people
  }

  // ClientUser (portal login): the e-mail is unique per organization, not globally, so the same one can
  // belong to several offices (e.g. a company served by two of them), each with its own password
  const clientUserCandidates = await prisma.clientUser.findMany({
    where: { email: { equals: email.trim(), mode: 'insensitive' }, isActive: true },
    include: { organization: { select: { name: true } } },
  })
  // Nobody with this e-mail: still one password check (same time as a real account)
  if (!user && clientUserCandidates.length === 0) await verifyPassword(password, DUMMY_HASH)
  for (const clientUser of clientUserCandidates) {
    if (await verifyPassword(password, clientUser.passwordHash)) {
      people.push(clientSessionPerson(clientUser))
      if (howMany === 'first') return people
    }
  }

  if (people.length === 0) throw new AppError(401, 'Credenciais inválidas')
  return people
}

// What a refresh token points to. sessionVersion: the person's number when the session was opened, so
// a change saved in the database refuses it even if Redis failed to end it. Absent in sessions opened before
// this check existed (2026-12): those are only ended through Redis, until they expire.
interface StoredSession {
  sub: string
  role: Role
  organizationId: string | null
  sessionVersion?: number
}

export interface SessionPerson {
  id: string
  name: string
  role: Role
  organizationId: string | null
  orgName: string | null
  sessionVersion: number
}

const endedInDatabase = (session: StoredSession, sessionVersion: number) =>
  session.sessionVersion !== undefined && session.sessionVersion !== sessionVersion

// readAtMs: the moment before `person` was read from the database
export async function buildSession(person: SessionPerson, readAtMs: number): Promise<LoginResponse> {
  const { id, name, role, organizationId, orgName } = person
  const accessToken = generateAccessToken({ sub: id, role, organizationId }, readAtMs)
  const refreshToken = uuidv4()
  const stored: StoredSession = { sub: id, role, organizationId, sessionVersion: person.sessionVersion }

  await redis
    .multi()
    .set(`refresh:${refreshToken}`, JSON.stringify(stored), 'EX', REFRESH_TTL_SECONDS)
    // Index of the person's sessions, so deactivating, demoting or a new password ends all of them
    .sadd(sessionsKey(id), refreshToken)
    .expire(sessionsKey(id), REFRESH_TTL_SECONDS)
    .exec()

  return { accessToken, refreshToken, user: { id, name, role, organizationId, orgName } }
}

// Changing my own password saves the new version in the database and, right after, in the session kept.
// Another tab renewing in between finds them different: it looks again before giving up.
const VERSION_RECHECKS = 3
const VERSION_RECHECK_MS = 100

export async function refreshSession(refreshToken: string): Promise<{ accessToken: string }> {
  for (let recheck = 0; recheck <= VERSION_RECHECKS; recheck++) {
    if (recheck > 0) await new Promise((resolve) => setTimeout(resolve, VERSION_RECHECK_MS))
    const session = await tryRefresh(refreshToken)
    if (session) return session
  }
  throw new AppError(401, 'Refresh token inválido ou expirado')
}

// null: the person's version is not the one of the session
async function tryRefresh(refreshToken: string): Promise<{ accessToken: string } | null> {
  const readAtMs = Date.now()
  const stored = await redis.get(`refresh:${refreshToken}`)
  if (!stored) throw new AppError(401, 'Refresh token inválido ou expirado')

  const payload = JSON.parse(stored) as StoredSession

  // A deactivated ClientUser must not be able to keep refreshing access tokens — the
  // access-scope check alone (getClientAccessScope) only closes this gap once the current
  // access token naturally expires, up to 15 minutes later; this closes it immediately for
  // the refresh path, which could otherwise be abused for up to the full 7-day refresh TTL.
  if (payload.role === 'CLIENT') {
    const clientUser = await prisma.clientUser.findUnique({
      where: { id: payload.sub },
      select: { isActive: true, sessionVersion: true },
    })
    if (!clientUser || !clientUser.isActive) {
      throw new AppError(401, 'Refresh token inválido ou expirado')
    }
    if (endedInDatabase(payload, clientUser.sessionVersion)) return null
    return { accessToken: generateAccessToken({ sub: payload.sub, role: 'CLIENT', organizationId: payload.organizationId }, readAtMs) }
  }

  // Staff and Master: the token carries what the database says now (a demoted manager does not keep
  // the old role until the session expires) and a deactivated person gets nothing
  const user = await prisma.user.findUnique({
    where: { id: payload.sub },
    select: { isActive: true, role: true, organizationId: true, sessionVersion: true },
  })
  if (!user || !user.isActive) {
    await revokeSessions(payload.sub)
    throw new AppError(401, 'Refresh token inválido ou expirado')
  }
  if (endedInDatabase(payload, user.sessionVersion)) return null
  return { accessToken: generateAccessToken({ sub: payload.sub, role: user.role as Role, organizationId: user.organizationId }, readAtMs) }
}

// Ends every open session of a person (refresh tokens; an access token already issued lives its
// last minutes). keepRefreshToken: the session the person is using right now, when it is theirs.
export async function revokeSessions(sub: string, keepRefreshToken?: string): Promise<void> {
  const tokens = await redis.smembers(sessionsKey(sub))
  const drop = tokens.filter((t) => t !== keepRefreshToken)
  const tx = redis.multi()
  tx.set(accessCutoffKey(sub), String(Date.now()), 'EX', ACCESS_CUTOFF_TTL_SECONDS)
  for (const t of drop) tx.del(`refresh:${t}`)
  if (drop.length > 0) tx.srem(sessionsKey(sub), ...drop)
  await tx.exec()
}

export async function logout(refreshToken: string): Promise<void> {
  const stored = await redis.get(`refresh:${refreshToken}`)
  await redis.del(`refresh:${refreshToken}`)
  if (stored) await redis.srem(sessionsKey((JSON.parse(stored) as StoredSession).sub), refreshToken)
}

export async function getMyProfile(sub: string, role: string) {
  if (role === 'CLIENT') {
    const clientUser = await prisma.clientUser.findUnique({
      where: { id: sub },
      select: { id: true, name: true, email: true, phone: true },
    })
    if (!clientUser) throw new AppError(404, 'Usuário não encontrado')
    return { ...clientUser, role: 'CLIENT' }
  }
  const user = await prisma.user.findUnique({
    where: { id: sub },
    select: { id: true, name: true, email: true, phone: true, role: true },
  })
  if (!user) throw new AppError(404, 'Usuário não encontrado')
  return user
}

export async function updateMyProfile(sub: string, role: string, data: UpdateProfileBody) {
  if (role === 'CLIENT') {
    const clientUser = await prisma.clientUser.findUnique({ where: { id: sub } })
    if (!clientUser) throw new AppError(404, 'Usuário não encontrado')
    return prisma.clientUser.update({
      where: { id: sub },
      data,
      select: { id: true, name: true, email: true, phone: true },
    })
  }
  const user = await prisma.user.findUnique({ where: { id: sub } })
  if (!user) throw new AppError(404, 'Usuário não encontrado')
  return prisma.user.update({
    where: { id: sub },
    data,
    select: { id: true, name: true, email: true, phone: true, role: true },
  })
}

export async function changePassword(
  sub: string,
  role: string,
  currentPassword: string,
  newPassword: string,
  keepRefreshToken?: string,
): Promise<void> {
  const isClient = role === 'CLIENT'
  const person = isClient
    ? await prisma.clientUser.findUnique({ where: { id: sub }, select: { passwordHash: true } })
    : await prisma.user.findUnique({ where: { id: sub }, select: { passwordHash: true } })
  if (!person) throw new AppError(404, 'Usuário não encontrado')
  if (!(await verifyPassword(currentPassword, person.passwordHash))) throw new AppError(400, 'Senha atual incorreta')
  const passwordHash = await hashPassword(newPassword)
  await refuseCurrentAccess(sub)

  const sessionVersion = await prisma.$transaction(async (tx) => {
    // Only over the password just checked: a reset made by the admin meanwhile must not be overwritten
    const where = { id: sub, passwordHash: person.passwordHash, isActive: true }
    const data = { passwordHash, ...passwordWrittenNow() }
    const saved = isClient ? await tx.clientUser.updateMany({ where, data }) : await tx.user.updateMany({ where, data })
    if (saved.count !== 1) throw new AppError(400, 'Senha atual incorreta')
    // A reset or invite link still open would overwrite the new password: it goes with it
    await tx.passwordLink.deleteMany({ where: { ...(isClient ? { clientUserId: sub } : { userId: sub }), usedAt: null } })
    const select = { sessionVersion: true }
    const now = isClient
      ? await tx.clientUser.findUniqueOrThrow({ where: { id: sub }, select })
      : await tx.user.findUniqueOrThrow({ where: { id: sub }, select })
    return now.sessionVersion
  })
  // A new password ends the other sessions (a stolen one included); the current one stays only when
  // the token sent is really this person's
  const kept = keepRefreshToken ? await redis.get(`refresh:${keepRefreshToken}`) : null
  const session = kept ? (JSON.parse(kept) as StoredSession) : null
  const keep = session?.sub === sub ? keepRefreshToken : undefined
  if (session && keep) {
    // It goes on with the new password; XX: a logout in the meantime is not undone
    const renewed: StoredSession = { ...session, sessionVersion }
    await redis.set(`refresh:${keep}`, JSON.stringify(renewed), 'KEEPTTL', 'XX')
  }
  await revokeSessions(sub, keep)
}
