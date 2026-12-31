import axios from 'axios'
import type { Prisma } from '@prisma/client'
import { logger } from '@/lib/logger'
import { prisma } from '@/lib/prisma'
import { sameEmail } from '@/lib/email-match'
import { AppError } from '@/errors/AppError'
import { hashPassword, generateRandomPassword } from '@/modules/auth/auth.service'
import * as asaas from '@/lib/asaas'
import { tellAutoHubs, updateIssuedCharges } from '@/modules/organizations/plan-change.service'
import { sendInvite, unusablePasswordHash } from '@/modules/password-links/password-links.service'
import type {
  UpdateOrgBody, RegisterOrgBody, CreateOrgByMasterBody, CreateOrgByMasterInput,
} from '@/modules/organizations/organizations.schema'

function generateSlug(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 50)
}

async function uniqueSlug(name: string): Promise<string> {
  const base = generateSlug(name)
  let slug = base
  let i = 1
  while (await prisma.organization.findUnique({ where: { slug } })) {
    slug = `${base}-${i++}`
  }
  return slug
}

// What the public route may show of the new admin: never the password hash
function publicUser(user: { id: string; name: string; email: string; role: string }) {
  return { id: user.id, name: user.name, email: user.email, role: user.role }
}

// Of another office or of someone of its staff (older rows may have upper case letters)
async function assertEmailFree(email: string): Promise<void> {
  const where = { email: sameEmail(email) }
  const [offices, staff] = await Promise.all([prisma.organization.count({ where }), prisma.user.count({ where })])
  if (offices + staff > 0) throw new AppError(409, 'E-mail já cadastrado')
}

export async function register(data: RegisterOrgBody) {
  await assertEmailFree(data.email)

  // Public signup is always a paid plan with its Asaas subscription (no public trial: it never
  // expired). Courtesy or manually billed offices are created by the Master.
  const plan = await prisma.plan.findUnique({ where: { id: data.planId } })
  if (!plan || !plan.isActive) throw new AppError(404, 'Plano não encontrado')

  const slug = await uniqueSlug(data.name)
  const passwordHash = await hashPassword(data.adminPassword)

  const { organization, user } = await prisma.$transaction(async (tx) => {
    const organization = await tx.organization.create({
      data: {
        name: data.name, slug, cnpj: data.cnpj, email: data.email,
        phone: data.phone, planId: data.planId,
      },
    })
    const user = await tx.user.create({
      data: {
        name: data.adminName, email: data.email, passwordHash, passwordSetAt: new Date(),
        role: 'ORG_ADMIN', organizationId: organization.id,
      },
    })
    return { organization, user }
  })

  try {
    const customer = await asaas.createCustomer({ name: data.name, email: data.email, cpfCnpj: data.cnpj })
    const subscription = await asaas.createSubscription({
      customer: customer.id,
      billingType: 'BOLETO',
      value: Number(plan.priceMonthly),
      cycle: 'MONTHLY',
      description: `Assinatura ${plan.name} — Tramita`,
    })
    await prisma.organization.update({
      where: { id: organization.id },
      data: { asaasCustomerId: customer.id, asaasSubscriptionId: subscription.id },
    })
    organization.asaasCustomerId = customer.id
    organization.asaasSubscriptionId = subscription.id
  } catch (err) {
    if (err instanceof AppError) throw err
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.organization.delete({ where: { id: organization.id } })
    // The billing's own reasons go to the log (no API key, no personal data) and to the person
    const asaasErrors = asaas.asaasErrorReasons(err)
    logger.error(
      { asaasErrors, status: axios.isAxiosError(err) ? err.response?.status : undefined, reason: err instanceof Error ? err.message : String(err) },
      'Cadastro do escritório: Asaas recusou a criação do cliente/assinatura',
    )
    const detail = asaasErrors.map((e) => e.slice(e.indexOf(': ') + 2)).filter(Boolean).join(' ')
    throw new AppError(502, detail ? `Erro ao integrar com sistema de cobrança: ${detail}` : 'Erro ao integrar com sistema de cobrança. Tente novamente.')
  }

  return { organization, user: publicUser(user) }
}

export async function createOrganizationByMaster(data: CreateOrgByMasterInput) {
  const access = data.access ?? 'invite'
  await assertEmailFree(data.email)

  const plan = await prisma.plan.findUnique({ where: { id: data.planId } })
  if (!plan || !plan.isActive) throw new AppError(404, 'Plano não encontrado')

  const slug = await uniqueSlug(data.name)
  // Temporary password only when asked; by invite the admin creates theirs (a password nobody knows meanwhile)
  const temporaryPassword = access === 'password' ? generateRandomPassword() : null
  const passwordHash = temporaryPassword ? await hashPassword(temporaryPassword) : await unusablePasswordHash()

  const { organization, user } = await prisma.$transaction(async (tx) => {
    const organization = await tx.organization.create({
      data: {
        name: data.name, slug, cnpj: data.cnpj, email: data.email,
        phone: data.phone, planId: data.planId, subscriptionStatus: 'ACTIVE',
        billingMode: data.createAsaasSubscription ? 'ASAAS' : 'MANUAL',
        manualNextDueDate: !data.createAsaasSubscription && data.manualNextDueDate ? dateOnlyToDate(data.manualNextDueDate) : null,
      },
    })
    const user = await tx.user.create({
      data: {
        name: data.adminName, email: data.email, passwordHash, passwordSetAt: temporaryPassword ? new Date() : null,
        role: 'ORG_ADMIN', organizationId: organization.id,
      },
    })
    return { organization, user }
  })

  if (data.createAsaasSubscription) {
    try {
      const customer = await asaas.createCustomer({ name: data.name, email: data.email, cpfCnpj: data.cnpj })
      const subscription = await asaas.createSubscription({
        customer: customer.id,
        billingType: 'BOLETO',
        value: Number(plan.priceMonthly),
        cycle: 'MONTHLY',
        description: `Assinatura ${plan.name} — Tramita`,
      })
      await prisma.organization.update({
        where: { id: organization.id },
        data: { asaasCustomerId: customer.id, asaasSubscriptionId: subscription.id },
      })
      organization.asaasCustomerId = customer.id
      organization.asaasSubscriptionId = subscription.id
    } catch (err) {
      await prisma.user.delete({ where: { id: user.id } })
      await prisma.organization.delete({ where: { id: organization.id } })
      throw new AppError(502, 'Erro ao integrar com sistema de cobrança. Tente novamente.')
    }
  }

  const created = { organization, user: { id: user.id, name: user.name, email: user.email, role: user.role } }
  if (temporaryPassword) return { ...created, temporaryPassword }
  // Only now, with everything saved (billing included): a failure above leaves no invite behind
  const invite = await sendInvite({ userId: user.id })
  return { ...created, invite }
}

export async function listPublicPlans() {
  return prisma.plan.findMany({ where: { isActive: true }, orderBy: { priceMonthly: 'asc' } })
}

export async function getOrgSubscription(organizationId: string) {
  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    include: {
      plan: { select: { id: true, name: true, maxClients: true, priceMonthly: true } },
      subscriptionHistory: { orderBy: { createdAt: 'desc' }, take: 20 },
      _count: { select: { clients: { where: { isActive: true } } } },
    },
  })
  if (!org) throw new AppError(404, 'Organização não encontrada')

  return {
    subscriptionStatus: org.subscriptionStatus,
    trialEndsAt: org.trialEndsAt,
    gracePeriodEndsAt: org.gracePeriodEndsAt,
    asaasSubscriptionId: org.asaasSubscriptionId,
    billingMode: org.billingMode,
    plan: org.plan,
    clientsCount: org._count.clients,
    subscriptionHistory: org.subscriptionHistory,
  }
}

// Everything or nothing: the plan, its history and the value charged change together. The billing is
// the last step inside the transaction, so a failure there undoes the rest.
// `by`: in a direct agreement the plan is arranged with AutoHubs, so only the Master changes it.
export async function changePlan(organizationId: string, planId: string, by: 'OFFICE' | 'MASTER' = 'OFFICE') {
  const plan = await prisma.plan.findUnique({ where: { id: planId } })
  if (!plan || !plan.isActive) throw new AppError(404, 'Plano não encontrado')

  const billed: { charge?: Charge; fromPlanId?: string } = {}
  let saved
  try {
    saved = await prisma.$transaction(async (tx) => {
      // Same lock as a new active client (assertClientSlot): the count below cannot change meanwhile
      await tx.$queryRaw`SELECT id FROM organizations WHERE id = ${organizationId} FOR NO KEY UPDATE`
      const org = await tx.organization.findUniqueOrThrow({
        where: { id: organizationId },
        include: { plan: { select: { name: true, priceMonthly: true } }, _count: { select: { clients: { where: { isActive: true } } } } },
      })
      if (by === 'OFFICE' && org.billingMode === 'MANUAL') throw new AppError(403, 'O plano do escritório é combinado com a AutoHubs. Fale com a AutoHubs para trocar.')
      if (org.planId === planId) return { org, from: null }
      if (org.subscriptionStatus === 'CANCELLED') throw new AppError(409, by === 'MASTER' ? 'A assinatura está cancelada. Reative antes de trocar o plano.' : 'A assinatura está cancelada. Fale com a AutoHubs para reativar.')

      const active = org._count.clients
      if (active > plan.maxClients) {
        const fits = plan.maxClients === 1 ? '1 cliente ativo' : `${plan.maxClients} clientes ativos`
        throw new AppError(422, `O plano ${plan.name} comporta ${fits} e o escritório tem ${active}. Desative clientes ou escolha um plano maior.`)
      }

      const updated = await tx.organization.update({ where: { id: organizationId }, data: { planId } })
      await tx.subscriptionHistory.create({ data: { organizationId, event: 'PLAN_CHANGED', planId } })
      // By direct agreement (MANUAL) the value is arranged with AutoHubs, outside Asaas
      if (org.billingMode === 'ASAAS' && org.asaasSubscriptionId) {
        billed.fromPlanId = org.planId
        billed.charge = await changeCharge(organizationId, org.asaasSubscriptionId, { value: Number(plan.priceMonthly), description: `Assinatura ${plan.name} — Tramita` })
      }
      return { org: updated, from: { name: org.plan.name, price: Number(org.plan.priceMonthly) } }
    }, { timeout: 50_000 }) // up to three calls to the billing, 15 s each
  } catch (err) {
    if (billed.charge && billed.fromPlanId) {
      logger.error({ organizationId, error: err instanceof Error ? err.name : 'unknown' }, 'Troca de plano: o Asaas aceitou e o banco não confirmou a gravação')
      await undoCharge(billed.charge, billed.fromPlanId)
    }
    throw err
  }

  const { org, from } = saved
  if (!from) return { ...org, chargesUpdated: null }
  const to = { name: plan.name, price: Number(plan.priceMonthly) }
  const chargesUpdated = billed.charge
    ? await updateIssuedCharges({ organizationId, planId, subscriptionId: billed.charge.subscriptionId, value: to.price })
    : null
  if (by === 'OFFICE' || chargesUpdated === false) {
    const charged = billed.charge?.before.value ?? from.price
    await tellAutoHubs({ organizationId, officeName: org.name, from: { name: from.name, price: charged }, to, chargesUpdated })
  }
  return { ...org, chargesUpdated }
}

interface Charge { organizationId: string; subscriptionId: string; attemptedValue: number; before: { value: number; description: string } }

const PLAN_KEPT = 'Não foi possível mudar o valor da cobrança. O plano continua o mesmo; tente de novo em alguns minutos.'

async function changeCharge(organizationId: string, subscriptionId: string, next: { value: number; description: string }): Promise<Charge> {
  const failed = (err: unknown) => logger.error(
    { organizationId, asaasErrors: asaas.asaasErrorReasons(err), status: axios.isAxiosError(err) ? err.response?.status : undefined, error: err instanceof Error ? err.name : 'unknown' },
    'Troca de plano: o Asaas não confirmou a mudança do valor da assinatura',
  )
  let charge: Charge
  try {
    // The value in force may not be the price of the plan (a price that changed later): it is what goes back
    const { value, description } = await asaas.getSubscription(subscriptionId)
    charge = { organizationId, subscriptionId, attemptedValue: next.value, before: { value, description: description ?? '' } }
  } catch (err) {
    failed(err)
    throw new AppError(502, PLAN_KEPT)
  }
  try {
    await asaas.updateSubscription(subscriptionId, next)
    return charge
  } catch (err) {
    failed(err)
    // Only a 4xx says that nothing changed there: without an answer the new value may be in force
    const status = axios.isAxiosError(err) ? err.response?.status : undefined
    if (status === undefined || status >= 500) await putChargeBack(charge)
    throw new AppError(502, PLAN_KEPT)
  }
}

// The billing accepted and the database did not save. The rollback released the lock, so another change
// may have been saved since: the value goes back only if the office is still in the plan it had.
async function undoCharge(charge: Charge, fromPlanId: string): Promise<void> {
  try {
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM organizations WHERE id = ${charge.organizationId} FOR NO KEY UPDATE`
      const { planId } = await tx.organization.findUniqueOrThrow({ where: { id: charge.organizationId }, select: { planId: true } })
      if (planId === fromPlanId) await putChargeBack(charge)
    }, { timeout: 70_000 }) // may wait for another change before its own call
  } catch (err) {
    if (err instanceof AppError) throw err
    throw chargeUnconfirmed(charge, err)
  }
}

async function putChargeBack(charge: Charge): Promise<void> {
  try {
    await asaas.updateSubscription(charge.subscriptionId, charge.before)
  } catch (err) {
    throw chargeUnconfirmed(charge, err)
  }
}

function chargeUnconfirmed({ organizationId, subscriptionId, attemptedValue, before }: Charge, err: unknown): AppError {
  logger.error(
    { organizationId, subscriptionId, expectedValue: before.value, attemptedValue, error: err instanceof Error ? err.name : 'unknown' },
    'Troca de plano desfeita, mas o valor da assinatura no Asaas pode ter ficado o novo: conferir',
  )
  return new AppError(502, 'O plano continua o mesmo, mas não deu para confirmar o valor da cobrança. Fale com a AutoHubs antes da próxima.')
}

// ── Master functions (kept from Phase 2) ─────────────────────────────────────

export async function listOrganizations() {
  const orgs = await prisma.organization.findMany({
    include: {
      plan: { select: { name: true } },
      _count: {
        select: {
          clients: { where: { isActive: true } },
          users: { where: { isActive: true } },
        },
      },
    },
    orderBy: { createdAt: 'desc' },
  })
  return orgs.map((org) => ({
    id: org.id, name: org.name, slug: org.slug, email: org.email,
    subscriptionStatus: org.subscriptionStatus, planId: org.planId,
    planName: org.plan.name, clientsCount: org._count.clients,
    usersCount: org._count.users, createdAt: org.createdAt,
    billingMode: org.billingMode, manualNextDueDate: org.manualNextDueDate,
  }))
}

export async function getOrganization(id: string) {
  const org = await prisma.organization.findUnique({
    where: { id },
    include: {
      plan: { select: { name: true } },
      _count: {
        select: {
          clients: { where: { isActive: true } },
          users: { where: { isActive: true } },
        },
      },
      subscriptionHistory: { orderBy: { createdAt: 'desc' } },
      users: {
        where: { isActive: true },
        select: { id: true, name: true, email: true, role: true },
        orderBy: { createdAt: 'asc' },
      },
    },
  })
  if (!org) throw new AppError(404, 'Organização não encontrada')
  return {
    id: org.id, name: org.name, slug: org.slug, cnpj: org.cnpj, email: org.email,
    phone: org.phone, subscriptionStatus: org.subscriptionStatus, planId: org.planId,
    planName: org.plan.name, clientsCount: org._count.clients, usersCount: org._count.users,
    gracePeriodEndsAt: org.gracePeriodEndsAt, trialEndsAt: org.trialEndsAt,
    billingMode: org.billingMode, manualNextDueDate: org.manualNextDueDate, hasAsaasSubscription: org.asaasSubscriptionId !== null,
    subscriptionHistory: org.subscriptionHistory, createdAt: org.createdAt,
    users: org.users,
  }
}

export async function updateOrganization(id: string, data: UpdateOrgBody) {
  const org = await prisma.organization.findUnique({ where: { id } })
  if (!org) throw new AppError(404, 'Organização não encontrada')
  const { manualNextDueDate, planId, ...rest } = data
  if (manualNextDueDate !== undefined && org.billingMode !== 'MANUAL') {
    throw new AppError(422, 'Escritório cobrado pelo Asaas não tem vencimento manual')
  }
  // Same path as the office's own change: limit of clients, charge and history
  const changed = planId !== undefined && planId !== org.planId ? await changePlan(id, planId, 'MASTER') : null
  const updated = await prisma.organization.update({
    where: { id },
    data: {
      ...rest,
      ...(manualNextDueDate !== undefined ? { manualNextDueDate: manualNextDueDate ? dateOnlyToDate(manualNextDueDate) : null } : {}),
    },
  })
  // false: the plan changed and a charge already issued may not have
  return { ...updated, chargesUpdated: changed?.chargesUpdated ?? null }
}

function dateOnlyToDate(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`)
}
