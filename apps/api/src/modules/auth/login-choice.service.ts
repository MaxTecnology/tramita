import { v4 as uuidv4 } from 'uuid'
import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { redis } from '@/lib/redis'
import { AppError } from '@/errors/AppError'
import { buildSession, clientSessionPerson, signIn, staffSessionPerson, type SessionPerson } from '@/modules/auth/auth.service'
import type { LoginResponse, OfficeChoice } from '@/modules/auth/auth.types'

// The same e-mail and password may open more than one access (a client of two offices). Who signs in
// gets the list and a short single-use code, exchanged here for the session of the one they pick.

const CHOICE_TTL_SECONDS = 5 * 60
const choiceKey = (token: string) => `login-choice:${token}`

const storedChoiceSchema = z.array(z.object({
  id: z.string(),
  kind: z.enum(['STAFF', 'CLIENT']),
  // The person's number when the password was checked: a password changed since then refuses the entry
  sessionVersion: z.number(),
}))

// For a caller that can ask: with one access only, straight in
export async function loginOrChoose(email: string, password: string): Promise<LoginResponse | OfficeChoice> {
  const { people, readAtMs } = await signIn(email, password)
  return people.length > 1 ? offerChoice(people) : buildSession(people[0], readAtMs)
}

export async function offerChoice(people: SessionPerson[]): Promise<OfficeChoice> {
  const choiceToken = uuidv4()
  const stored: z.infer<typeof storedChoiceSchema> = people.map((p) => ({
    id: p.id, kind: p.role === 'CLIENT' ? 'CLIENT' : 'STAFF', sessionVersion: p.sessionVersion,
  }))
  await redis.set(choiceKey(choiceToken), JSON.stringify(stored), 'EX', CHOICE_TTL_SECONDS)
  return { choiceToken, accounts: people.map(({ id, role, orgName }) => ({ id, role, orgName })) }
}

const expired = () => new AppError(401, 'A escolha expirou. Entre de novo com seu e-mail e senha.')

export async function enterOffice(choiceToken: string, accountId: string): Promise<LoginResponse> {
  const { person, readAtMs } = await takeChoice(choiceToken, accountId)
  return buildSession(person, readAtMs)
}

// The person picked, read again now; the code is spent
export async function takeChoice(choiceToken: string, accountId: string): Promise<{ person: SessionPerson; readAtMs: number }> {
  const raw = await redis.get(choiceKey(choiceToken))
  if (!raw) throw expired()
  const account = storedChoiceSchema.parse(JSON.parse(raw)).find((a) => a.id === accountId)
  if (!account) throw new AppError(400, 'Escolha uma das contabilidades da lista')
  // Single use: of two requests at the same time, only one deletes it
  if ((await redis.del(choiceKey(choiceToken))) !== 1) throw expired()

  const readAtMs = Date.now()
  const person = account.kind === 'CLIENT' ? await activeClient(account.id) : await activeStaff(account.id)
  if (!person || person.sessionVersion !== account.sessionVersion) throw expired()
  return { person, readAtMs }
}

const organization = { select: { name: true } } as const

async function activeClient(id: string): Promise<SessionPerson | null> {
  const row = await prisma.clientUser.findFirst({ where: { id, isActive: true }, include: { organization } })
  return row && clientSessionPerson(row)
}

async function activeStaff(id: string): Promise<SessionPerson | null> {
  const row = await prisma.user.findFirst({ where: { id, isActive: true }, include: { organization } })
  return row && staffSessionPerson(row)
}
