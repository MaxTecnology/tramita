import type { ClientDevice, Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { generateAccessToken } from '@/lib/jwt'
import { logger } from '@/lib/logger'
import { AppError } from '@/errors/AppError'
import { refuseCurrentAccess, signIn, type SessionPerson } from '@/modules/auth/auth.service'
import { offerChoice, takeChoice } from '@/modules/auth/login-choice.service'
import { appToken, heldBy, readAppToken } from '@/modules/auth/app-token'
import { APP_VERSION, type AppDevice, type AppVersionQuery } from '@/modules/auth/auth.schema'
import type { AppTokens, LoginResponse, OfficeChoice } from '@/modules/auth/auth.types'

// Session of the client's app, one per phone and office. Kept in the database (losing Redis signs nobody
// out) and good for 90 days since the last use.
const DAY_MS = 24 * 60 * 60 * 1000
const SESSION_MS = 90 * DAY_MS
// Two renewals at once, or a retry right after: both get the same new token
const RETRY_MS = 60_000
// A session that is over stays this long, then goes
const ENDED_RETENTION_MS = 90 * DAY_MS

const fromNow = (ms: number) => new Date(Date.now() + ms)
const over = () => new AppError(401, 'Sua sessão terminou. Entre de novo.')

export async function appLogin(email: string, password: string, device: AppDevice): Promise<LoginResponse | OfficeChoice> {
  const { people, readAtMs } = await signIn(email, password)
  const clients = people.filter((person) => person.role === 'CLIENT')
  return clients.length > 1 ? offerChoice(clients) : openSession(clients[0] ?? people[0], readAtMs, device)
}

export async function appEnterOffice(choiceToken: string, accountId: string, device: AppDevice): Promise<LoginResponse> {
  const { person, readAtMs } = await takeChoice(choiceToken, accountId)
  return openSession(person, readAtMs, device)
}

async function openSession(person: SessionPerson, readAtMs: number, device: AppDevice): Promise<LoginResponse> {
  const { id, name, role, organizationId, orgName, sessionVersion } = person
  if (role !== 'CLIENT' || organizationId === null) throw new AppError(403, 'O aplicativo é só para clientes. Entre no Tramita pelo navegador.')
  const { id: deviceId, generation } = await prisma.clientDevice.create({
    data: { ...device, clientUserId: id, organizationId, sessionVersion, expiresAt: fromNow(SESSION_MS) },
  })
  return {
    accessToken: generateAccessToken({ sub: id, role, organizationId }, readAtMs),
    refreshToken: appToken(deviceId, generation),
    user: { id, name, role, organizationId, orgName },
  }
}

// The number the phone gets next, or null: this token had already been replaced, so there is a copy of it in use
function nextGeneration(device: ClientDevice, presented: number): Prisma.ClientDeviceUpdateInput | null {
  const advance = { generation: device.generation + 1, previousGeneration: presented, rotatedAt: new Date(Date.now()) }
  if (presented === device.generation) return advance
  if (presented !== device.previousGeneration) return null
  // The one in force was never used: its answer was lost. Later than a retry it gets another number, so if both
  // are in use (a copied token), the second to renew ends the session
  return Date.now() - device.rotatedAt.getTime() < RETRY_MS ? {} : advance
}

export async function refreshAppSession(refreshToken: string, appVersion: string): Promise<AppTokens> {
  const token = readAppToken(refreshToken)
  if (!token) throw over()
  const readAtMs = Date.now()
  const result = await prisma.$transaction(async (tx) => {
    // One renewal at a time. The device before the person: whoever changes the password writes the person and
    // then the device, and this one only reads the person
    await tx.$queryRaw`SELECT id FROM client_devices WHERE id = ${token.deviceId} FOR UPDATE`
    const device = await tx.clientDevice.findUnique({ where: { id: token.deviceId } })
    if (!device || device.endedAt || device.expiresAt.getTime() <= Date.now()) return null
    const person = await tx.clientUser.findUniqueOrThrow({ where: { id: device.clientUserId }, select: { isActive: true, sessionVersion: true } })
    const valid = person.isActive && person.sessionVersion === device.sessionVersion
    const next = valid ? nextGeneration(device, token.generation) : null
    if (!next) {
      await tx.clientDevice.update({ where: { id: device.id }, data: { endedAt: new Date(Date.now()), pushToken: null } })
      return { device, copied: valid }
    }
    const data = { ...next, appVersion, lastUsedAt: new Date(Date.now()), expiresAt: fromNow(SESSION_MS) }
    return { device: await tx.clientDevice.update({ where: { id: device.id }, data }), copied: false, renewed: true }
  })
  if (!result) throw over()
  const { device } = result
  if (result.copied) {
    logger.warn({ event: 'app_session_reused', deviceId: device.id, organizationId: device.organizationId }, 'Sessão do aplicativo encerrada: token já substituído foi usado de novo')
    // The access token of the copy stops too; the person's other sessions just renew theirs. With Redis down it
    // lives its last minutes: the session itself is already over
    await refuseCurrentAccess(device.clientUserId).catch((err: unknown) => {
      logger.warn({ event: 'app_access_cutoff_failed', deviceId: device.id, error: err instanceof Error ? err.name : 'unknown' }, 'Token de acesso da cópia vale até vencer')
    })
  }
  if (!result.renewed) throw over()
  return {
    accessToken: generateAccessToken({ sub: device.clientUserId, role: 'CLIENT', organizationId: device.organizationId }, readAtMs),
    refreshToken: appToken(device.id, device.generation),
  }
}

export async function appLogout(refreshToken: string): Promise<void> {
  const token = readAppToken(refreshToken)
  if (!token) return
  await prisma.clientDevice.updateMany({ where: { ...heldBy(token), endedAt: null }, data: { endedAt: new Date(), pushToken: null } })
}

// Turns the notices on (or off: null) for the sessions the phone holds. Whoever else had this phone's token loses it:
// a person who left without internet, or a session opened again, would get what is no longer theirs, or get it twice
export async function setAppPush(refreshTokens: string[], pushToken: string | null): Promise<void> {
  const now = new Date(Date.now())
  // The token before the one in force only while its answer may still be on the way: an older one may be a copy
  const held = refreshTokens.flatMap((token) => readAppToken(token) ?? []).map(({ deviceId, generation }) => ({
    id: deviceId, OR: [{ generation }, { previousGeneration: generation, rotatedAt: { gt: new Date(now.getTime() - RETRY_MS) } }],
  }))
  if (held.length === 0) throw over()
  await prisma.$transaction(async (tx) => {
    // Two people registering the same phone at once: one after the other
    if (pushToken) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${pushToken}))`
    const devices = await tx.clientDevice.findMany({
      where: { OR: held, endedAt: null, expiresAt: { gt: now } },
      select: { id: true, sessionVersion: true, clientUser: { select: { isActive: true, sessionVersion: true } } },
    })
    const ids = devices.filter((d) => d.clientUser.isActive && d.clientUser.sessionVersion === d.sessionVersion).map((d) => d.id)
    if (ids.length === 0) throw over()
    if (pushToken) await tx.clientDevice.updateMany({ where: { pushToken, id: { notIn: ids } }, data: { pushToken: null } })
    await tx.clientDevice.updateMany({ where: { id: { in: ids }, endedAt: null }, data: { pushToken, pushTokenAt: now } })
  })
}

const parts = (version: string) => version.split('.').map(Number)
function isOlder(version: string, minimum: string): boolean {
  const [a, b] = [parts(version), parts(minimum)]
  const different = a.findIndex((n, i) => n !== b[i])
  return different !== -1 && a[different] < b[different]
}

// Asked at every opening of the app: one warning for each wrong value is enough
const warnedMinimums = new Set<string>()

// Old versions stay on phones for months: the app asks when it opens, and tells the person to update
export function checkAppVersion({ platform, version }: AppVersionQuery): { supported: boolean; minimumVersion: string | null } {
  const variable = platform === 'IOS' ? 'APP_MIN_VERSION_IOS' : 'APP_MIN_VERSION_ANDROID'
  const minimumVersion = process.env[variable]?.trim() || null
  if (minimumVersion && !APP_VERSION.test(minimumVersion)) {
    if (!warnedMinimums.has(`${variable}=${minimumVersion}`)) {
      warnedMinimums.add(`${variable}=${minimumVersion}`)
      logger.warn({ event: 'invalid_app_min_version', variable }, 'Versão mínima do aplicativo ignorada: use o formato 1.2.0')
    }
    return { supported: true, minimumVersion: null }
  }
  return { supported: !minimumVersion || !isOlder(version, minimumVersion), minimumVersion }
}

export async function purgeEndedDevices(now: Date = new Date()): Promise<number> {
  const limit = new Date(now.getTime() - ENDED_RETENTION_MS)
  const { count } = await prisma.clientDevice.deleteMany({ where: { OR: [{ endedAt: { lt: limit } }, { expiresAt: { lt: limit } }] } })
  return count
}
