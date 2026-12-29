import { createHash, randomBytes } from 'node:crypto'
import { isAxiosError } from 'axios'
import type { PasswordLinkKind, Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { sameEmail } from '@/lib/email-match'
import { redis } from '@/lib/redis'
import { logger } from '@/lib/logger'
import { appUrl } from '@/lib/app-url'
import { sendEmail } from '@/lib/mailer'
import { sendWhatsApp } from '@/lib/maximizebot'
import { wrapEmailHtml } from '@/lib/email-template'
import { normalizarTelefoneBr } from '@/lib/phone'
import { CLIENT_DEACTIVATED } from '@/modules/clients/client-active'
import { AppError } from '@/errors/AppError'
import { buildSession, clearLoginAttempts, hashPassword, passwordWrittenNow, refuseCurrentAccess, revokeSessions } from '@/modules/auth/auth.service'
import type { LoginResponse, Role } from '@/modules/auth/auth.types'
import { subscriptionStopped } from '@/lib/subscription'
import { countPortalInvite } from './portal-invite-budget'

// Who a link sets the password of: a staff member (User) or a portal user (ClientUser)
export type LinkSubject = { userId: string } | { clientUserId: string }
export interface Delivery { email: boolean; whatsapp: boolean }
const NOT_SENT: Delivery = { email: false, whatsapp: false }

const EXPIRED_MESSAGE = 'Este link não vale mais: ele expirou, já foi usado ou foi trocado por um mais novo. Peça um novo link.'

function positiveEnv(name: string, fallback: number): number {
  const value = Number(process.env[name])
  return Number.isFinite(value) && value > 0 ? value : fallback
}
// An invite can be resent from the platform, so it does not need to live long; a reset is used right away
const inviteTtlHours = () => positiveEnv('INVITE_LINK_TTL_HOURS', 48)
const resetTtlMinutes = () => positiveEnv('RESET_LINK_TTL_MINUTES', 60)

// How long the links live, for the screens that tell the person (they follow the env, never a fixed text)
export function linkValidity(): { inviteHours: number; resetMinutes: number } {
  return { inviteHours: inviteTtlHours(), resetMinutes: resetTtlMinutes() }
}
const FORGOT_WINDOW_SECONDS = 60 * 60
// "Forgot my password": per e-mail and address asking (someone else asking cannot use up yours) and a
// wider ceiling per e-mail (no flooding an inbox from many addresses)
const forgotBudgetPerAddress = () => positiveEnv('PASSWORD_FORGOT_PER_EMAIL_IP_MAX', 3)
const forgotBudgetPerEmail = () => positiveEnv('PASSWORD_FORGOT_PER_EMAIL_MAX', 10)
const RESEND_COOLDOWN_SECONDS = 60

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')
// Only the hash is stored: someone reading the database cannot use an open link
export const hashToken = sha256
const subjectWhere = (s: LinkSubject): { userId: string } | { clientUserId: string } =>
  'userId' in s ? { userId: s.userId } : { clientUserId: s.clientUserId }
const subjectId = (s: LinkSubject) => ('userId' in s ? s.userId : s.clientUserId)

// What a failed send leaves in the log: never the error itself, whose request carries the link and
// the office's WhatsApp token
function failure(err: unknown) {
  if (isAxiosError(err)) return { status: err.response?.status, code: err.code }
  return { error: err instanceof Error ? err.name : 'unknown' }
}

// A password nobody knows, for someone who will create theirs through the invite
export async function unusablePasswordHash(): Promise<string> {
  return hashPassword(randomBytes(32).toString('hex'))
}

// Open invites and resets stop working (a password was set some other way, or the e-mail changed)
export async function closeOpenLinks(subject: LinkSubject, db: Prisma.TransactionClient | typeof prisma = prisma): Promise<void> {
  await db.passwordLink.deleteMany({ where: { ...subjectWhere(subject), usedAt: null } })
}

// Never created a password: the invite is what lets them in (it is issued again if the old one is gone)
async function neverSetPassword(subject: LinkSubject): Promise<boolean> {
  const row = 'userId' in subject
    ? await prisma.user.findUnique({ where: { id: subject.userId }, select: { passwordSetAt: true } })
    : await prisma.clientUser.findUnique({ where: { id: subject.clientUserId }, select: { passwordSetAt: true } })
  return !!row && row.passwordSetAt === null
}

// keepOpen: the invite already open stays valid (a renewal only drops it once the new one is delivered)
async function issue(subject: LinkSubject, kind: PasswordLinkKind, keepOpen = false): Promise<string> {
  const token = randomBytes(32).toString('base64url')
  const expiresAt = new Date(Date.now() + (kind === 'INVITE' ? inviteTtlHours() * 3_600_000 : resetTtlMinutes() * 60_000))
  const create = prisma.passwordLink.create({ data: { ...subjectWhere(subject), kind, tokenHash: hashToken(token), expiresAt } })
  // A new invite replaces the open one: only the last message sent works. Resets are not replaced, so
  // nobody can kill the link you just received by asking again with your e-mail (they expire soon).
  if (kind === 'INVITE' && !keepOpen) {
    await prisma.$transaction([prisma.passwordLink.deleteMany({ where: { ...subjectWhere(subject), kind, usedAt: null } }), create])
  } else {
    await create
  }
  return token
}

interface Recipient { name: string; email: string; phone: string | null; organizationId: string | null }

async function recipientOf(subject: LinkSubject): Promise<Recipient | null> {
  const select = { name: true, email: true, phone: true, organizationId: true, isActive: true }
  const row = 'userId' in subject
    ? await prisma.user.findUnique({ where: { id: subject.userId }, select })
    : await prisma.clientUser.findUnique({ where: { id: subject.clientUserId }, select })
  return row && row.isActive ? row : null
}

// The greeting goes out from the office's number and e-mail: only a word made of letters (with hyphen
// or apostrophe) is used, so a "name" typed as a link or anything else never travels in the message
const NAME_WORD = /^\p{L}[\p{L}\p{M}'’-]{0,39}$/u
const firstName = (name: string): string => {
  const word = name.trim().split(/\s+/)[0] ?? ''
  return NAME_WORD.test(word) ? word : ''
}
const greeting = (name: string): string => {
  const first = firstName(name)
  return first ? `Olá, ${first}!` : 'Olá!'
}

function messageFor(kind: PasswordLinkKind, name: string, orgName: string | null, link: string, portal: boolean) {
  const where = orgName ? ` de ${orgName}` : ''
  if (kind === 'INVITE') {
    return {
      subject: 'Crie sua senha no Tramita',
      text: [
        greeting(name),
        portal
          ? `Você recebeu acesso ao portal${where} no Tramita, onde acompanha seus processos, envia documentos e vê as guias.`
          : `Você foi convidado para a equipe${where} no Tramita.`,
        `Para entrar, crie sua senha neste link: ${link}`,
        `O link vale por ${inviteTtlHours()} horas e só pode ser usado uma vez. Se ele expirar, abra-o mesmo assim e toque em "Receber um novo link do convite".`,
      ].join('\n'),
      cta: 'Criar minha senha',
    }
  }
  return {
    subject: 'Redefina sua senha no Tramita',
    text: [
      greeting(name),
      `Recebemos um pedido para criar uma nova senha no Tramita${where}.`,
      `Crie a nova senha neste link: ${link}`,
      `O link vale por ${resetTtlMinutes()} minutos e só pode ser usado uma vez. Se não foi você quem pediu, ignore esta mensagem: sua senha continua a mesma.`,
    ].join('\n'),
    cta: 'Criar nova senha',
  }
}

// Sends the link by e-mail and, for an invite, also by WhatsApp when the office has it on and the
// person has a phone. A channel that fails is logged and reported, never thrown.
async function deliver(subject: LinkSubject, kind: PasswordLinkKind, token: string, who: Recipient, emailOnly = false): Promise<Delivery> {
  const link = `${appUrl()}/senha?token=${token}`
  const org = who.organizationId
    ? await prisma.organization.findUnique({
      where: { id: who.organizationId },
      select: { name: true, notificationConfig: { select: { whatsappEnabled: true, maximizebotToken: true } } },
    })
    : null
  const msg = messageFor(kind, who.name, org?.name ?? null, link, 'clientUserId' in subject)
  const result: Delivery = { email: false, whatsapp: false }
  // Written as soon as one channel worked: a crash during the other must not turn a delivered invite into
  // "never invited" (and into a second one). A failure to write does not either.
  const delivered = () => prisma.passwordLink.updateMany({ where: { tokenHash: hashToken(token) }, data: { deliveredAt: new Date() } })
    .catch((err: unknown) => logger.error({ kind, subject, ...failure(err) }, 'password link delivery not recorded'))

  try {
    await sendEmail(who.email, msg.subject, msg.text, wrapEmailHtml(msg.subject, msg.text, link, msg.cta))
    result.email = true
    await delivered()
  } catch (err) {
    logger.error({ kind, subject, ...failure(err) }, 'password link e-mail failed')
  }

  const config = org?.notificationConfig
  if (kind === 'INVITE' && !emailOnly && who.phone && config?.whatsappEnabled && config.maximizebotToken) {
    try {
      // Staff phones are stored as typed: the WhatsApp API wants digits with the country code
      await sendWhatsApp(config.maximizebotToken, { number: normalizarTelefoneBr(who.phone), body: `*${msg.subject}*\n\n${msg.text}` })
      result.whatsapp = true
      if (!result.email) await delivered()
    } catch (err) {
      logger.error({ kind, subject, ...failure(err) }, 'password link WhatsApp failed')
    }
  }
  if ((result.email || result.whatsapp) && kind === 'INVITE' && 'clientUserId' in subject && who.organizationId) {
    await countPortalInvite(who.organizationId)
      .catch((err: unknown) => logger.error({ kind, subject, ...failure(err) }, 'portal invite not counted in the daily limit'))
  }
  return result
}

// Invite right after creating someone: the person is saved already, so nothing here may fail the
// request — whatever goes wrong comes back as "not sent" and the office resends
export async function sendInvite(subject: LinkSubject): Promise<Delivery> {
  try {
    const who = await recipientOf(subject)
    if (!who) return NOT_SENT
    return await deliver(subject, 'INVITE', await issue(subject, 'INVITE'), who)
  } catch (err) {
    logger.error({ subject, ...failure(err) }, 'invite failed')
    return NOT_SENT
  }
}

// Every company they follow is deactivated: nothing goes out to them until one is back
async function waitsForClient(clientUserId: string): Promise<boolean> {
  const [active, all] = await Promise.all([
    prisma.clientUserAccess.count({ where: { clientUserId, client: { isActive: true } } }),
    prisma.clientUserAccess.count({ where: { clientUserId } }),
  ])
  return active === 0 && all > 0
}

// Invite of a portal user by the office. Null: it waits for the client to be reactivated (see sendHeldInvites)
export async function invitePortalUser(clientUserId: string): Promise<Delivery | null> {
  try {
    if (!(await waitsForClient(clientUserId))) return await sendInvite({ clientUserId })
    await holdInvite({ clientUserId })
    return null
  } catch (err) {
    logger.error({ subject: { clientUserId }, ...failure(err) }, 'invite failed')
    return NOT_SENT
  }
}

// The client is back: whoever was added meanwhile gets the invite that waited
// Never throws: the client is active already, and the pending ones are in the portal access list
export async function sendHeldInvites(clientId: string): Promise<void> {
  try {
    const people = await prisma.clientUser.findMany({
      where: {
        isActive: true, passwordSetAt: null, accesses: { some: { clientId } },
        passwordLinks: { some: { kind: 'INVITE' }, none: { kind: 'INVITE', deliveredAt: { not: null } } },
      },
      select: { id: true },
    })
    for (const { id } of people) {
      // Being invited right now by a resend or the batch: a second one would kill the link of the first
      if (await takeInviteTurn({ clientUserId: id })) await sendInvite({ clientUserId: id })
    }
  } catch (err) {
    logger.error({ clientId, ...failure(err) }, 'held invites not sent')
  }
}

// Someone created deactivated: the invite waits (shown as pending) and goes when they are reactivated
export async function holdInvite(subject: LinkSubject): Promise<void> {
  await issue(subject, 'INVITE')
}

// One invite at a time per person, and at most one a minute, whoever asks (office, batch or the person)
export async function takeInviteTurn(subject: LinkSubject): Promise<boolean> {
  return (await redis.set(`invite-resend:${subjectId(subject)}`, '1', 'EX', RESEND_COOLDOWN_SECONDS, 'NX')) === 'OK'
}
export async function releaseInviteTurn(subject: LinkSubject): Promise<void> {
  await redis.del(`invite-resend:${subjectId(subject)}`)
}

// Resend from the office: only to an active person of the office who has not created the password
// yet, at most once a minute (staff resend is the admin's; the route checks the role)
async function resend(subject: LinkSubject): Promise<Delivery> {
  if (!(await neverSetPassword(subject))) throw new AppError(409, 'Esta pessoa já criou a senha. Para trocar, use "Redefinir senha".')
  if (!(await takeInviteTurn(subject))) throw new AppError(429, 'Aguarde um minuto para reenviar o convite.')
  return sendInvite(subject)
}

export async function resendUserInvite(userId: string, organizationId: string): Promise<Delivery> {
  const user = await prisma.user.findFirst({
    where: { id: userId, organizationId, isActive: true, role: { in: ['ORG_MANAGER', 'ORG_MEMBER'] } },
    select: { id: true },
  })
  if (!user) throw new AppError(404, 'Usuário não encontrado')
  return resend({ userId })
}

export async function resendClientUserInvite(clientUserId: string, organizationId: string): Promise<Delivery> {
  const clientUser = await prisma.clientUser.findFirst({ where: { id: clientUserId, organizationId, isActive: true }, select: { id: true } })
  if (!clientUser) throw new AppError(404, 'Usuário de cliente não encontrado')
  if (await waitsForClient(clientUserId)) throw new AppError(409, CLIENT_DEACTIVATED)
  const delivery = await resend({ clientUserId })
  // Reached at last: leaves the "not delivered" list of the batch
  if (delivery.email || delivery.whatsapp) {
    await prisma.portalInviteRunRecipient.updateMany({ where: { clientUserId, status: 'FAILED' }, data: { status: 'SENT', finishedAt: new Date() } })
  }
  return delivery
}

// Whose invite this link is, when it can be renewed: the last invite of an active person who never
// created a password (a replaced link no longer exists), at most once a minute. null: nothing to send.
export async function invitedByLink(tokenHash: string): Promise<LinkSubject | null> {
  const link = await prisma.passwordLink.findUnique({
    where: { tokenHash },
    select: {
      kind: true, usedAt: true, userId: true, clientUserId: true,
      user: { select: { isActive: true, passwordSetAt: true } }, clientUser: { select: { isActive: true, passwordSetAt: true } },
    },
  })
  const person = link?.user ?? link?.clientUser
  if (!link || link.kind !== 'INVITE' || link.usedAt || !person?.isActive || person.passwordSetAt) return null
  const subject: LinkSubject | null = link.userId ? { userId: link.userId } : link.clientUserId ? { clientUserId: link.clientUserId } : null
  if (!subject) return null
  return (await takeInviteTurn(subject)) ? subject : null
}

// A new invite asked by the person, to the registered e-mail only. The link they have is dropped only when
// the new one is delivered: with the e-mail down they can still ask again. Gone meanwhile (the office sent a
// newer one), nothing to do. false: the e-mail failed (try again)
export async function renewInvite(subject: LinkSubject, oldTokenHash: string): Promise<boolean> {
  const who = await recipientOf(subject)
  if (!who || !(await neverSetPassword(subject))) return true
  // Same rule as the office's own resend
  if (who.organizationId && await subscriptionStopped(who.organizationId)) return true
  if ((await prisma.passwordLink.count({ where: { tokenHash: oldTokenHash } })) === 0) return true
  const token = await issue(subject, 'INVITE', true)
  const { email } = await deliver(subject, 'INVITE', token, who, true)
  await prisma.passwordLink.deleteMany({ where: { tokenHash: email ? oldTokenHash : hashToken(token), usedAt: null } })
  return email
}

// Counts one request in a window; the key starts with its expiry in the same step (a crash between
// counting and expiring would block the e-mail for good)
async function countInWindow(key: string): Promise<number> {
  const res = await redis.multi().set(key, '0', 'EX', FORGOT_WINDOW_SECONDS, 'NX').incr(key).exec()
  return Number(res?.[1]?.[1] ?? 0)
}

// "Forgot my password": counts the request now (same cost whether the e-mail exists or not); the route
// then queues the delivery, so neither the answer nor its timing says whether the e-mail is registered.
// false = over the budget: the answer is the same and nothing is sent.
export async function requestPasswordReset(email: string, ip: string): Promise<boolean> {
  const emailKey = sha256(email)
  const perAddress = await countInWindow(`password-forgot:${emailKey}:${sha256(ip)}`)
  const perEmail = await countInWindow(`password-forgot:${emailKey}`)
  return perAddress <= forgotBudgetPerAddress() && perEmail <= forgotBudgetPerEmail()
}

// The worker's job: a reset link for each active person with this e-mail (staff and portal). A send that
// fails fails the job, so the queue tries again (an unknown e-mail is a job that does nothing). On a retry
// the people already served are skipped (`alreadySent`), and each success is reported (`onSent`) so the
// job can remember it: one e-mail per person, not one per attempt.
export async function deliverPasswordReset(
  email: string,
  opts: { alreadySent?: string[]; onSent?: (subjectId: string) => Promise<void> } = {},
): Promise<void> {
  const skip = new Set(opts.alreadySent ?? [])
  const match = { email: sameEmail(email), isActive: true }
  const [users, clientUsers] = await Promise.all([
    prisma.user.findMany({ where: match, select: { id: true } }),
    prisma.clientUser.findMany({ where: match, select: { id: true } }),
  ])
  const subjects: LinkSubject[] = [
    ...users.map((u) => ({ userId: u.id })),
    ...clientUsers.map((c) => ({ clientUserId: c.id })),
  ]
  let failed = 0
  for (const subject of subjects) {
    if (skip.has(subjectId(subject))) continue
    const who = await recipientOf(subject)
    if (!who) continue
    const sent = await deliver(subject, 'RESET', await issue(subject, 'RESET'), who)
    if (sent.email) await opts.onSent?.(subjectId(subject))
    else failed++
  }
  if (failed > 0) throw new Error(`password reset e-mail failed for ${failed} account(s)`)
}

async function openLink(token: string) {
  const link = await prisma.passwordLink.findUnique({
    where: { tokenHash: hashToken(token) },
    include: {
      user: { select: { id: true, name: true, email: true, role: true, isActive: true, organizationId: true, organization: { select: { name: true } } } },
      clientUser: { select: { id: true, name: true, email: true, isActive: true, organizationId: true, organization: { select: { name: true } } } },
    },
  })
  const person = link?.user ?? link?.clientUser
  if (!link || !person || link.usedAt || link.expiresAt <= new Date() || !person.isActive) {
    throw new AppError(410, EXPIRED_MESSAGE)
  }
  return { link, person }
}

export async function inspectPasswordLink(token: string): Promise<{ kind: PasswordLinkKind; firstName: string }> {
  const { link, person } = await openLink(token)
  return { kind: link.kind, firstName: firstName(person.name) }
}

// Sets the password through the link and signs the person in. The link works once: two tabs
// submitting together — only the first marks it used.
export async function usePasswordLink(token: string, password: string): Promise<LoginResponse> {
  const { link, person } = await openLink(token)
  const subject: LinkSubject = link.userId ? { userId: link.userId } : { clientUserId: link.clientUserId! }
  const passwordHash = await hashPassword(password)
  await refuseCurrentAccess(person.id)

  const sessionVersion = await prisma.$transaction(async (tx) => {
    // The person before their links, the order of whoever edits or deactivates them: the other way round, the two would deadlock.
    // NO KEY: a new link points to the person, and whoever is writing one must not wait for this
    await ('userId' in subject
      ? tx.$queryRaw`SELECT id FROM users WHERE id = ${subject.userId} FOR NO KEY UPDATE`
      : tx.$queryRaw`SELECT id FROM client_users WHERE id = ${subject.clientUserId} FOR NO KEY UPDATE`)
    const taken = await tx.passwordLink.updateMany({
      where: { id: link.id, usedAt: null, expiresAt: { gt: new Date() } },
      data: { usedAt: new Date() },
    })
    if (taken.count !== 1) throw new AppError(410, EXPIRED_MESSAGE)
    // Still active now (someone may have deactivated the person while the page was open)
    const where = { id: subjectId(subject), isActive: true }
    const saved = 'userId' in subject
      ? await tx.user.updateMany({ where, data: { passwordHash, ...passwordWrittenNow() } })
      : await tx.clientUser.updateMany({ where, data: { passwordHash, ...passwordWrittenNow() } })
    if (saved.count !== 1) throw new AppError(410, EXPIRED_MESSAGE)
    await closeOpenLinks(subject, tx)
    return (await sessionFields(subject, tx)).sessionVersion
  })

  // A new password ends the sessions opened with the old one
  await revokeSessions(person.id)
  await clearLoginAttempts(person.id, person.email)
  // Read again after the cutoff above: the role may have changed, or the access ended, while the password was
  // being saved
  const readAtMs = Date.now()
  const now = await sessionFields(subject, prisma)
  if (!now.isActive || now.sessionVersion !== sessionVersion) throw new AppError(401, 'Seu acesso mudou agora há pouco. Entre de novo.')
  return buildSession({
    id: person.id, name: person.name, role: now.role, organizationId: person.organizationId,
    orgName: person.organization?.name ?? null, sessionVersion,
  }, readAtMs)
}

async function sessionFields(subject: LinkSubject, db: Prisma.TransactionClient): Promise<{ role: Role; isActive: boolean; sessionVersion: number }> {
  const select = { isActive: true, sessionVersion: true }
  if ('userId' in subject) {
    const user = await db.user.findUniqueOrThrow({ where: { id: subject.userId }, select: { ...select, role: true } })
    return { ...user, role: user.role as Role }
  }
  return { ...(await db.clientUser.findUniqueOrThrow({ where: { id: subject.clientUserId }, select })), role: 'CLIENT' }
}
