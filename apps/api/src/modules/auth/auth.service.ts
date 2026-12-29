import bcrypt from 'bcryptjs'
import { randomInt } from 'node:crypto'
import { v4 as uuidv4 } from 'uuid'
import { normalizarTelefoneBr } from '@/lib/phone'
import { prisma } from '@/lib/prisma'
import { redis } from '@/lib/redis'
import { ACCESS_TOKEN_TTL_SECONDS, generateAccessToken } from '@/lib/jwt'
import { sameEmail } from '@/lib/email-match'
import { heldBy, readAppToken } from '@/modules/auth/app-token'
import { AppError } from '@/errors/AppError'
import type { ClientUser, User } from '@prisma/client'
import type { LoginResponse, Role } from '@/modules/auth/auth.types'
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
// account answers 429 until the window passes; a login that opens every access of the e-mail clears it
const LOGIN_WINDOW_SECONDS = 15 * 60
const loginAttemptsKey = (email: string) => `login-attempts:${email.trim().toLowerCase()}`
function loginBudget(): number {
  const value = Number(process.env.RATE_LIMIT_LOGIN_MAX ?? 10)
  return Number.isInteger(value) && value > 0 ? value : 10
}
// After the person creates a new password. Only when theirs is the one active access of the e-mail: the tries
// may be against another (theirs may also have been deactivated meanwhile, leaving just the other)
export async function clearLoginAttempts(personId: string, email: string): Promise<void> {
  const active = { where: { email: sameEmail(email), isActive: true }, select: { id: true } }
  const [staff, clients] = await Promise.all([prisma.user.findMany(active), prisma.clientUser.findMany(active)])
  if ([...staff, ...clients].some((access) => access.id !== personId)) return
  await redis.del(loginAttemptsKey(email))
}
// Compared when the e-mail does not exist, so the answer takes as long as for a real account
const DUMMY_HASH = bcrypt.hashSync('tramita-dummy-password', 10)

export async function login(email: string, password: string): Promise<LoginResponse> {
  const { people, readAtMs } = await signIn(email, password)
  return buildSession(people[0], readAtMs)
}

// Checks the e-mail and password within the budget of tries of the account. people: every active access
// they open, never empty (nobody → 401); readAtMs: the moment before reading them, for buildSession
export async function signIn(email: string, password: string): Promise<{ people: SessionPerson[]; readAtMs: number }> {
  const attemptsKey = loginAttemptsKey(email)
  // Counted before the password is checked (~100 ms): tries sent together cannot all find the counter low
  if ((await countAttempt(attemptsKey)) > loginBudget()) {
    throw new AppError(429, 'Muitas tentativas de login. Tente de novo em alguns minutos.')
  }
  // Before reading anyone: the password may change while it is checked
  const readAtMs = Date.now()
  try {
    const { people, all } = await peopleWithPassword(email, password)
    // Opening every access of this e-mail clears the tries. Opening only some stays counted as one: it was
    // also a guess at the others, and whoever controls one access could change its password to each guess
    if (all) await redis.del(attemptsKey)
    return { people, readAtMs }
  } catch (err) {
    if (!(err instanceof AppError && err.statusCode === 401)) await giveAttemptBack(attemptsKey)
    throw err
  }
}

// The key always starts with its expiry, in the same step
async function countAttempt(key: string): Promise<number> {
  const res = await redis.multi().set(key, '0', 'EX', LOGIN_WINDOW_SECONDS, 'NX').incr(key).exec()
  const [error, count] = res?.[1] ?? []
  if (error || typeof count !== 'number') throw error ?? new Error('login attempt not counted')
  return count
}

// The password was not checked (database down). Expired meanwhile: starts at 1 and goes to 0, never below
async function giveAttemptBack(key: string): Promise<void> {
  await redis.multi().set(key, '1', 'EX', LOGIN_WINDOW_SECONDS, 'NX').decr(key).exec()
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

// The active people this e-mail and password open, staff first; nobody → 401. all: no other active access
// has this e-mail with another password
async function peopleWithPassword(email: string, password: string): Promise<{ people: SessionPerson[]; all: boolean }> {
  const organization = { select: { name: true } }
  // ClientUser (portal login): the e-mail is unique per organization, not globally, so the same one can
  // belong to several offices (e.g. a company served by two of them), each with its own password
  // User: one per e-mail, but older sign-ups may have the same one in another case
  const [users, clientUsers] = await Promise.all([
    prisma.user.findMany({ where: { email: sameEmail(email) }, include: { organization }, orderBy: { createdAt: 'asc' } }),
    prisma.clientUser.findMany({ where: { email: sameEmail(email), isActive: true }, include: { organization } }),
  ])
  // Nobody with this e-mail: still one password check (same time as a real account)
  if (users.length === 0 && clientUsers.length === 0) await verifyPassword(password, DUMMY_HASH)

  const people: SessionPerson[] = []
  // A deactivated staff member keeps the row (history, authorship) but never signs in again
  for (const user of users) {
    if ((await verifyPassword(password, user.passwordHash)) && user.isActive) people.push(staffSessionPerson(user))
  }
  for (const clientUser of clientUsers) {
    if (await verifyPassword(password, clientUser.passwordHash)) people.push(clientSessionPerson(clientUser))
  }
  if (people.length === 0) throw new AppError(401, 'Credenciais inválidas')
  return { people, all: people.length === clientUsers.length + users.filter((user) => user.isActive).length }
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

// One saved before it was checked goes on as it is until the person changes it: it must not hold the name
function phoneToSave(sent: string | null | undefined, saved: string | null): string | null | undefined {
  if (sent === undefined || (sent && sent.trim() === saved?.trim())) return undefined
  return sent ? normalizarTelefoneBr(sent) : null
}

export async function updateMyProfile(sub: string, role: string, { name, phone }: UpdateProfileBody) {
  if (role === 'CLIENT') {
    const clientUser = await prisma.clientUser.findUnique({ where: { id: sub } })
    if (!clientUser) throw new AppError(404, 'Usuário não encontrado')
    return prisma.clientUser.update({
      where: { id: sub },
      data: { name, phone: phoneToSave(phone, clientUser.phone) },
      select: { id: true, name: true, email: true, phone: true },
    })
  }
  const user = await prisma.user.findUnique({ where: { id: sub } })
  if (!user) throw new AppError(404, 'Usuário não encontrado')
  return prisma.user.update({
    where: { id: sub },
    data: { name, phone: phoneToSave(phone, user.phone) },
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
  // Same budget as the login, counted per person: whoever got hold of an open session must not guess the password
  const attemptsKey = `password-attempts:${sub}`
  if ((await countAttempt(attemptsKey)) > loginBudget()) throw new AppError(429, 'Muitas tentativas de trocar a senha. Tente de novo em alguns minutos.')
  if (!(await verifyPassword(currentPassword, person.passwordHash))) throw new AppError(400, 'Senha atual incorreta')
  await redis.del(attemptsKey)
  const passwordHash = await hashPassword(newPassword)
  await refuseCurrentAccess(sub)

  const phone = isClient && keepRefreshToken ? readAppToken(keepRefreshToken) : null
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
    // The app in use goes on with the new password: only when the phone is really this person's and the token is
    // one it may still be holding
    if (phone) await tx.clientDevice.updateMany({ where: { ...heldBy(phone), clientUserId: sub, sessionVersion: now.sessionVersion - 1 }, data: now })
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
