import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { prisma } from '@/lib/prisma'
import {
  register, getOrgSubscription, changePlan, getOrganization, createOrganizationByMaster, updateOrganization,
} from '@/modules/organizations/organizations.service'
import { createTestPlan, createTestOrg, createTestUser, createTestClient, generateValidCnpj } from '@/test/helpers'
import * as asaas from '@/lib/asaas'
import * as planQueue from './plan-change.queue'
import { PLAN_CHANGE_JOB_OPTIONS } from './plan-change.queue'
import type { PlanChange } from './plan-change.service'
import * as mailer from '@/lib/mailer'
import { AxiosError, AxiosHeaders } from 'axios'
import { logger } from '@/lib/logger'

let enqueued: PlanChange[]
// The worker, after the change
const work = (attemptsMade = 0) => planQueue.processPlanChangeJob({ data: enqueued.at(-1)!, attemptsMade, opts: PLAN_CHANGE_JOB_OPTIONS })
const brtDate = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })

beforeEach(() => {
  vi.spyOn(mailer, 'sendEmail').mockResolvedValue()
  vi.spyOn(asaas, 'createCustomer').mockResolvedValue({ id: 'cus_test123', name: 'Test', email: 'test@test.com' })
  vi.spyOn(asaas, 'createSubscription').mockResolvedValue({ id: 'sub_test123', status: 'ACTIVE' })
  vi.spyOn(asaas, 'cancelSubscription').mockResolvedValue(undefined)
  vi.spyOn(asaas, 'updateSubscription').mockResolvedValue({ id: 'sub_test123', status: 'ACTIVE' })
  vi.spyOn(asaas, 'listPendingCharges').mockResolvedValue({ charges: [], hasMore: false })
  enqueued = []
  vi.spyOn(planQueue, 'enqueuePlanChange').mockImplementation(async (change) => { enqueued.push(change) })
  vi.spyOn(asaas, 'updateChargeValue').mockResolvedValue()
  vi.spyOn(asaas, 'getSubscription').mockResolvedValue({ id: 'sub_test123', status: 'ACTIVE', value: 150, description: 'Preço antigo' })
})

afterEach(() => vi.restoreAllMocks())

describe('register', () => {
  it('creates organization, ORG_ADMIN user, and calls Asaas', async () => {
    const plan = await createTestPlan({ name: 'Pro' })

    const result = await register({
      name: 'Contabilidade ABC',
      email: `abc-${Date.now()}@test.com`,
      adminName: 'Admin ABC',
      adminPassword: 'Senha@123',
      planId: plan.id,
    })

    expect(result.organization.name).toBe('Contabilidade ABC')
    expect(result.user.role).toBe('ORG_ADMIN')
    expect(asaas.createCustomer).toHaveBeenCalledWith(
      expect.objectContaining({ email: result.organization.email }),
    )
    expect(asaas.createSubscription).toHaveBeenCalledWith(
      expect.objectContaining({ customer: 'cus_test123', cycle: 'MONTHLY' }),
    )

    const org = await prisma.organization.findUnique({ where: { id: result.organization.id } })
    expect(org?.asaasCustomerId).toBe('cus_test123')
    expect(org?.asaasSubscriptionId).toBe('sub_test123')
  })

  it('throws 409 if email already registered', async () => {
    const plan = await createTestPlan()
    const email = `dup-${Date.now()}@test.com`
    await prisma.organization.create({
      data: { name: 'Existing', slug: `existing-${Date.now()}`, email, planId: plan.id },
    })

    await expect(
      register({ name: 'New', email, adminName: 'A', adminPassword: 'Senha@123', planId: plan.id }),
    ).rejects.toMatchObject({ statusCode: 409 })
  })

  it('throws 404 for inactive plan', async () => {
    const plan = await prisma.plan.create({
      data: { name: 'Old', maxClients: 10, priceMonthly: 50, features: {}, isActive: false },
    })

    await expect(
      register({
        name: 'Org',
        email: `org-${Date.now()}@test.com`,
        adminName: 'A',
        adminPassword: 'Senha@123',
        planId: plan.id,
      }),
    ).rejects.toMatchObject({ statusCode: 404 })
  })

  it('the public signup has no trial: "trial" is not a plan and nothing is created', async () => {
    await createTestPlan({ name: 'Starter' })
    await expect(register({
      name: 'Trial Org', email: `trial-${Date.now()}@test.com`, cnpj: generateValidCnpj(3),
      adminName: 'Admin', adminPassword: 'Senha@123', planId: 'trial',
    })).rejects.toMatchObject({ statusCode: 404 })
    expect(await prisma.organization.count({ where: { name: 'Trial Org' } })).toBe(0)
    expect(asaas.createCustomer).not.toHaveBeenCalled()
  })
})

describe('getOrgSubscription', () => {
  it('returns org subscription status and history', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    await prisma.subscriptionHistory.create({
      data: { organizationId: org.id, event: 'PAYMENT_CONFIRMED', amount: 197 },
    })

    const result = await getOrgSubscription(org.id)

    expect(result.subscriptionStatus).toBe('ACTIVE')
    expect(result.subscriptionHistory).toHaveLength(1)
    expect(result.subscriptionHistory[0].event).toBe('PAYMENT_CONFIRMED')
  })
})

describe('changePlan', () => {
  it('updates planId in DB', async () => {
    const oldPlan = await createTestPlan({ name: 'Starter' })
    const newPlan = await createTestPlan({ name: 'Pro', maxClients: 100 })
    const org = await createTestOrg(oldPlan.id)

    const updated = await changePlan(org.id, newPlan.id)
    expect(updated.planId).toBe(newPlan.id)
  })

  it('records the change in the subscription history; choosing the current plan records nothing', async () => {
    const oldPlan = await createTestPlan({ name: 'Starter' })
    const newPlan = await createTestPlan({ name: 'Pro', maxClients: 100 })
    const org = await createTestOrg(oldPlan.id)

    await changePlan(org.id, newPlan.id)
    await changePlan(org.id, newPlan.id)

    const history = await prisma.subscriptionHistory.findMany({ where: { organizationId: org.id, event: 'PLAN_CHANGED' } })
    expect(history).toHaveLength(1)
    expect(history[0]?.planId).toBe(newPlan.id)
  })

  it('throws 404 for nonexistent plan', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)

    await expect(changePlan(org.id, 'nonexistent-plan')).rejects.toMatchObject({ statusCode: 404 })
  })

  const billedByAsaas = async () => {
    const oldPlan = await createTestPlan({ name: 'Starter' })
    const newPlan = await createTestPlan({ name: 'Pro', maxClients: 100, priceMonthly: 199.9 })
    const org = await createTestOrg(oldPlan.id)
    await prisma.organization.update({ where: { id: org.id }, data: { asaasSubscriptionId: 'sub_1' } })
    return { oldPlan, newPlan, org }
  }

  it('charges the new price from the next charge on; choosing the current plan calls nothing', async () => {
    const { newPlan, org } = await billedByAsaas()

    await changePlan(org.id, newPlan.id)
    await changePlan(org.id, newPlan.id)

    expect(asaas.updateSubscription).toHaveBeenCalledTimes(1)
    expect(asaas.updateSubscription).toHaveBeenCalledWith('sub_1', { value: 199.9, description: 'Assinatura Pro — Tramita' })
  })

  it('no answer from the billing: the value charged before goes back, whatever it was', async () => {
    const { oldPlan, newPlan, org } = await billedByAsaas()
    vi.mocked(asaas.updateSubscription).mockRejectedValueOnce(new Error('timeout'))

    await expect(changePlan(org.id, newPlan.id)).rejects.toMatchObject({ statusCode: 502, message: expect.stringContaining('O plano continua o mesmo') })

    expect(asaas.updateSubscription).toHaveBeenLastCalledWith('sub_1', { value: 150, description: 'Preço antigo' })
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: org.id } })).planId).toBe(oldPlan.id)
  })

  it('refused by the billing: nothing was changed there, so nothing is put back', async () => {
    const { newPlan, org } = await billedByAsaas()
    vi.mocked(asaas.updateSubscription).mockRejectedValue(new AxiosError('bad', '400', undefined, undefined, { status: 400, data: {}, statusText: '', headers: {}, config: { headers: new AxiosHeaders() } }))
    await expect(changePlan(org.id, newPlan.id)).rejects.toMatchObject({ statusCode: 502 })
    expect(asaas.updateSubscription).toHaveBeenCalledTimes(1)
  })

  it('the value could not be put back either: says to check it, and leaves both values in the log', async () => {
    const { newPlan, org } = await billedByAsaas()
    vi.mocked(asaas.updateSubscription).mockRejectedValue(new Error('down'))
    const error = vi.spyOn(logger, 'error')
    await expect(changePlan(org.id, newPlan.id)).rejects.toMatchObject({ statusCode: 502, message: expect.stringContaining('Fale com a AutoHubs') })
    expect(error).toHaveBeenCalledWith(expect.objectContaining({ organizationId: org.id, expectedValue: 150, attemptedValue: 199.9 }), expect.any(String))
  })

  // The connection drops after the billing accepted: the commit fails
  const dropTransaction = () => prisma.$executeRaw`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = current_database() AND state = 'idle in transaction' AND pid <> pg_backend_pid()`

  it('the billing accepted and the database did not save: the value goes back', async () => {
    const { oldPlan, newPlan, org } = await billedByAsaas()
    vi.mocked(asaas.updateSubscription).mockImplementationOnce(async () => { await dropTransaction(); return { id: 'sub_1', status: 'ACTIVE' } })
    await expect(changePlan(org.id, newPlan.id)).rejects.toThrow()
    expect(asaas.updateSubscription).toHaveBeenLastCalledWith('sub_1', { value: 150, description: 'Preço antigo' })
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: org.id } })).planId).toBe(oldPlan.id)
  })

  it('another change was saved meanwhile: its value is not overwritten', async () => {
    const { newPlan, org } = await billedByAsaas()
    const other = await createTestPlan({ name: 'Outro', maxClients: 100 })
    vi.mocked(asaas.updateSubscription).mockImplementationOnce(async () => {
      await dropTransaction()
      await prisma.organization.update({ where: { id: org.id }, data: { planId: other.id } })
      return { id: 'sub_1', status: 'ACTIVE' }
    })
    await expect(changePlan(org.id, newPlan.id)).rejects.toThrow()
    expect(asaas.updateSubscription).toHaveBeenCalledTimes(1)
  })

  it('a cancelled subscription has no charge to change', async () => {
    const { newPlan, org } = await billedByAsaas()
    await prisma.organization.update({ where: { id: org.id }, data: { subscriptionStatus: 'CANCELLED' } })
    await expect(changePlan(org.id, newPlan.id)).rejects.toMatchObject({ statusCode: 409, message: 'A assinatura está cancelada. Fale com a AutoHubs para reativar.' })
    expect(asaas.updateSubscription).not.toHaveBeenCalled()
  })

  it('a refusal of the billing leaves the plan and the history as they were', async () => {
    const { oldPlan, newPlan, org } = await billedByAsaas()
    vi.mocked(asaas.updateSubscription).mockRejectedValue(new Error('down'))

    await expect(changePlan(org.id, newPlan.id)).rejects.toMatchObject({ statusCode: 502 })

    expect((await prisma.organization.findUniqueOrThrow({ where: { id: org.id } })).planId).toBe(oldPlan.id)
    expect(await prisma.subscriptionHistory.count({ where: { organizationId: org.id } })).toBe(0)
  })

  it('by direct agreement only AutoHubs changes the plan, without touching the billing', async () => {
    const { oldPlan, newPlan, org } = await billedByAsaas()
    await prisma.organization.update({ where: { id: org.id }, data: { billingMode: 'MANUAL' } })

    await expect(changePlan(org.id, newPlan.id)).rejects.toMatchObject({ statusCode: 403, message: 'O plano do escritório é combinado com a AutoHubs. Fale com a AutoHubs para trocar.' })
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: org.id } })).planId).toBe(oldPlan.id)

    await updateOrganization(org.id, { planId: newPlan.id })
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: org.id } })).planId).toBe(newPlan.id)
    expect(await prisma.subscriptionHistory.count({ where: { organizationId: org.id, event: 'PLAN_CHANGED' } })).toBe(1)
    expect(asaas.updateSubscription).not.toHaveBeenCalled()
    expect(enqueued).toEqual([])
  })

  it('AutoHubs changing the plan of an office billed by Asaas changes the charge too, and follows the same limit', async () => {
    const { newPlan, org } = await billedByAsaas()
    await updateOrganization(org.id, { planId: newPlan.id })
    expect(asaas.updateSubscription).toHaveBeenCalledWith('sub_1', { value: 199.9, description: 'Assinatura Pro — Tramita' })
    const small = await createTestPlan({ name: 'Mini', maxClients: 1 })
    await createTestClient(org.id)
    await createTestClient(org.id)
    await expect(updateOrganization(org.id, { planId: small.id })).rejects.toMatchObject({ statusCode: 422 })
  })

  // Asaas issues a charge up to 40 days before it is due
  const charge = (id: string, dueDate: string) => ({ id, dueDate, value: 150, billingType: 'BOLETO' })
  const day = (month: number, n: number) => new Date(Date.UTC(Number(brtDate().slice(0, 4)), Number(brtDate().slice(5, 7)) - 1 + month, n)).toISOString().slice(0, 10)

  it('the charge of this month keeps its value; those already issued for the next months get the new one', async () => {
    const { newPlan, org } = await billedByAsaas()
    const next = charge('pay_next', day(1, 15))
    vi.mocked(asaas.listPendingCharges).mockResolvedValue({ charges: [charge('pay_now', brtDate()), next], hasMore: false })
    await changePlan(org.id, newPlan.id)
    await work()
    expect(vi.mocked(asaas.updateChargeValue).mock.calls).toEqual([[next, 199.9]])
  })

  const master = (organizationId: string) => prisma.user.create({ data: { organizationId, name: 'Master', email: `master-${Date.now()}@test.com`, passwordHash: 'x', role: 'MASTER' } })

  it('tells AutoHubs what changed, so the difference can be arranged; not when AutoHubs itself changed it', async () => {
    const { newPlan, org } = await billedByAsaas()
    const { email } = await master(org.id)
    await changePlan(org.id, newPlan.id)
    await work()
    expect(mailer.sendEmail).toHaveBeenCalledTimes(1)
    const [to, subject, body] = vi.mocked(mailer.sendEmail).mock.calls[0]
    expect([to, subject]).toEqual([email, `${org.name} trocou de plano: Starter para Pro`])
    // The value that was charged, not the price of the plan
    expect(body).toMatch(/Antes: Starter, R\$\s150,00/)
    expect(body).toMatch(/A cobrança deste mês não mudou/)
    expect(body).toMatch(/próximos meses já saem com o valor novo/)

    await updateOrganization(org.id, { planId: org.planId })
    await work()
    expect(mailer.sendEmail).toHaveBeenCalledTimes(1)
  })

  it('an issued charge that could not be changed is tried again; in the end AutoHubs is told to check it, whoever changed the plan', async () => {
    const { newPlan, org } = await billedByAsaas()
    await master(org.id)
    vi.mocked(asaas.listPendingCharges).mockResolvedValue({ charges: [charge('pay_next', day(1, 15)), charge('pay_after', day(2, 15))], hasMore: false })
    vi.mocked(asaas.updateChargeValue).mockRejectedValueOnce(new Error('down'))
    await updateOrganization(org.id, { planId: newPlan.id })
    await expect(work()).rejects.toThrow()
    expect(asaas.updateChargeValue).toHaveBeenCalledTimes(2) // the first failure does not stop the others
    expect(mailer.sendEmail).not.toHaveBeenCalled()

    vi.mocked(asaas.updateChargeValue).mockRejectedValue(new Error('down'))
    await work(PLAN_CHANGE_JOB_OPTIONS.attempts - 1)
    expect(vi.mocked(mailer.sendEmail).mock.calls[0][2]).toMatch(/Confira no Asaas/)
  })

  it('changed on the last day of a month and done after midnight: the month that counts is the one of the change', async () => {
    const { newPlan, org } = await billedByAsaas()
    const today = charge('pay_today', brtDate())
    vi.mocked(asaas.listPendingCharges).mockResolvedValue({ charges: [today], hasMore: false })
    await changePlan(org.id, newPlan.id)
    await prisma.subscriptionHistory.updateMany({ where: { organizationId: org.id }, data: { createdAt: new Date(`${day(-1, 28)}T15:00:00Z`) } })
    await work()
    expect(vi.mocked(asaas.updateChargeValue).mock.calls).toEqual([[today, 199.9]])
  })

  it('an address that fails does not keep the others from hearing; what they hear has a key of its own', async () => {
    const { newPlan, org } = await billedByAsaas()
    await master(org.id)
    await prisma.user.create({ data: { organizationId: org.id, name: 'Outro', email: `outro-${Date.now()}@test.com`, passwordHash: 'x', role: 'MASTER' } })
    await changePlan(org.id, newPlan.id)
    vi.mocked(mailer.sendEmail).mockRejectedValueOnce(new Error('refused'))
    await expect(work()).rejects.toThrow()
    expect(mailer.sendEmail).toHaveBeenCalledTimes(2)
    vi.mocked(asaas.listPendingCharges).mockRejectedValue(new Error('down'))
    await work(PLAN_CHANGE_JOB_OPTIONS.attempts - 1)
    const keys = vi.mocked(mailer.sendEmail).mock.calls.map((call) => call[5])
    expect(new Set(keys).size).toBe(4)
  })

  it('more charges than the billing listed: never says that all of them changed', async () => {
    const { newPlan, org } = await billedByAsaas()
    vi.mocked(asaas.listPendingCharges).mockResolvedValue({ charges: [], hasMore: true })
    await changePlan(org.id, newPlan.id)
    await expect(work()).rejects.toThrow()
  })

  it('another change saved before the worker: the charges are up to that one, and AutoHubs hears of both', async () => {
    const { newPlan, org } = await billedByAsaas()
    await master(org.id)
    vi.mocked(asaas.listPendingCharges).mockResolvedValue({ charges: [charge('pay_next', day(1, 15))], hasMore: false })
    await changePlan(org.id, newPlan.id)
    const first = enqueued[0]
    await changePlan(org.id, org.planId)
    await planQueue.processPlanChangeJob({ data: first, attemptsMade: 0, opts: { attempts: 5 } })
    expect(asaas.updateChargeValue).not.toHaveBeenCalled()
    expect(mailer.sendEmail).toHaveBeenCalledTimes(1)
  })

  it('the queue is down: nothing changes and the value goes back', async () => {
    const { oldPlan, newPlan, org } = await billedByAsaas()
    vi.mocked(planQueue.enqueuePlanChange).mockRejectedValue(new Error('redis'))
    await expect(changePlan(org.id, newPlan.id)).rejects.toMatchObject({ statusCode: 503 })
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: org.id } })).planId).toBe(oldPlan.id)
    expect(asaas.updateSubscription).toHaveBeenLastCalledWith('sub_1', { value: 150, description: 'Preço antigo' })
  })

  it('a change that was not saved: the worker does nothing', async () => {
    const { newPlan, org } = await billedByAsaas()
    await master(org.id)
    await changePlan(org.id, newPlan.id)
    await prisma.subscriptionHistory.deleteMany({ where: { organizationId: org.id } })
    const warn = vi.spyOn(logger, 'warn')
    await work()
    expect(asaas.listPendingCharges).not.toHaveBeenCalled()
    expect(mailer.sendEmail).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ organizationId: org.id }), expect.stringContaining('não foi salva'))
  })

  it('refuses a plan smaller than the active clients; the inactive ones do not count', async () => {
    const { oldPlan, org } = await billedByAsaas()
    const small = await createTestPlan({ name: 'Mini', maxClients: 1 })
    const first = await createTestClient(org.id)
    await createTestClient(org.id)

    await expect(changePlan(org.id, small.id)).rejects.toMatchObject({
      statusCode: 422, message: 'O plano Mini comporta 1 cliente ativo e o escritório tem 2. Desative clientes ou escolha um plano maior.',
    })
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: org.id } })).planId).toBe(oldPlan.id)
    expect(asaas.updateSubscription).not.toHaveBeenCalled()

    await prisma.client.update({ where: { id: first.id }, data: { isActive: false } })
    expect((await changePlan(org.id, small.id)).planId).toBe(small.id)
  })
})

describe('createOrganizationByMaster', () => {
  it('creates organization with ACTIVE status and a generated password, without calling Asaas', async () => {
    const plan = await createTestPlan({ name: 'Pro' })

    const result = await createOrganizationByMaster({
      name: 'Escritório Manual',
      email: `manual-${Date.now()}@test.com`,
      planId: plan.id,
      adminName: 'Admin Manual',
      createAsaasSubscription: false,
      access: 'password',
    })

    expect(result.organization.subscriptionStatus).toBe('ACTIVE')
    expect(result.organization.asaasCustomerId).toBeNull()
    expect(result.user.role).toBe('ORG_ADMIN')
    if (!('temporaryPassword' in result)) throw new Error('expected a temporary password')
    expect(result.temporaryPassword).toHaveLength(12)
    expect(asaas.createCustomer).not.toHaveBeenCalled()

    const stored = await prisma.user.findUnique({ where: { id: result.user.id } })
    expect(stored?.passwordHash).not.toBe(result.temporaryPassword)
  })

  it('by default the office admin gets an invite to create the password (like the rest of the system)', async () => {
    const plan = await createTestPlan({ name: 'Pro' })
    const mails: { to: string; text: string }[] = []
    vi.spyOn(mailer, 'sendEmail').mockImplementation(async (to: string, _s: string, text: string) => { mails.push({ to, text }) })
    const email = `convite-${Date.now()}@test.com`

    const result = await createOrganizationByMaster({ name: 'Escritório Convite', email, planId: plan.id, adminName: 'Ana Admin', createAsaasSubscription: false })

    expect(result).not.toHaveProperty('temporaryPassword')
    expect(result).toMatchObject({ invite: { email: true, whatsapp: false } })
    expect(mails.map((m) => m.to)).toEqual([email])
    expect(mails[0].text).toMatch(/senha\?token=/)
    expect(await prisma.passwordLink.count({ where: { userId: result.user.id, kind: 'INVITE', usedAt: null } })).toBe(1)
  })

  it('no invite goes out when the billing setup fails (nothing was created)', async () => {
    const plan = await createTestPlan({ name: 'Pro' })
    const send = vi.spyOn(mailer, 'sendEmail').mockResolvedValue()
    vi.mocked(asaas.createCustomer).mockRejectedValueOnce(new Error('Asaas fora'))

    await expect(createOrganizationByMaster({
      name: 'Escritório Falha', email: `falha-${Date.now()}@test.com`, cnpj: generateValidCnpj(7), planId: plan.id,
      adminName: 'Admin', createAsaasSubscription: true,
    })).rejects.toMatchObject({ statusCode: 502 })
    expect(send).not.toHaveBeenCalled()
  })

  it('creates Asaas customer and subscription when createAsaasSubscription is true', async () => {
    const plan = await createTestPlan({ name: 'Pro' })

    const result = await createOrganizationByMaster({
      name: 'Escritório Com Asaas',
      email: `comasaas-${Date.now()}@test.com`,
      cnpj: '12345678000190',
      planId: plan.id,
      adminName: 'Admin Asaas',
      createAsaasSubscription: true,
    })

    expect(asaas.createCustomer).toHaveBeenCalledWith(
      expect.objectContaining({ cpfCnpj: '12345678000190' }),
    )
    expect(asaas.createSubscription).toHaveBeenCalled()
    expect(result.organization.asaasCustomerId).toBe('cus_test123')
  })

  it('rolls back organization and user when Asaas fails', async () => {
    const plan = await createTestPlan({ name: 'Pro' })
    vi.mocked(asaas.createCustomer).mockRejectedValueOnce(new Error('Asaas down'))

    await expect(
      createOrganizationByMaster({
        name: 'Escritório Falho',
        email: `falho-${Date.now()}@test.com`,
        cnpj: '12345678000190',
        planId: plan.id,
        adminName: 'Admin Falho',
        createAsaasSubscription: true,
      }),
    ).rejects.toThrow('Erro ao integrar com sistema de cobrança')

    const org = await prisma.organization.findFirst({ where: { name: 'Escritório Falho' } })
    expect(org).toBeNull()
  })

  it('throws 409 when email is already registered', async () => {
    const plan = await createTestPlan({ name: 'Pro' })
    const email = `dup-${Date.now()}@test.com`
    await createOrganizationByMaster({
      name: 'Primeiro', email, planId: plan.id, adminName: 'Admin', createAsaasSubscription: false,
    })

    await expect(
      createOrganizationByMaster({
        name: 'Segundo', email, planId: plan.id, adminName: 'Admin 2', createAsaasSubscription: false,
      }),
    ).rejects.toThrow('E-mail já cadastrado')
  })

  it('throws 404 when plan does not exist', async () => {
    await expect(
      createOrganizationByMaster({
        name: 'Sem Plano',
        email: `semplano-${Date.now()}@test.com`,
        planId: 'plan-inexistente',
        adminName: 'Admin',
        createAsaasSubscription: false,
      }),
    ).rejects.toThrow('Plano não encontrado')
  })
})

describe('getOrganization', () => {
  it('includes the list of active users', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    await createTestUser(org.id, { role: 'ORG_ADMIN', email: `admin-${Date.now()}@test.com` })

    const result = await getOrganization(org.id)

    expect(result.users).toHaveLength(1)
    expect(result.users[0]).toMatchObject({ role: 'ORG_ADMIN' })
  })
})
