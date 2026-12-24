import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { test, expect } from '../fixtures'

const API = process.env.E2E_API_URL ?? 'http://localhost:3901'
const API_DIR = fileURLToPath(new URL('../../../api', import.meta.url))

// The day a client arrives: link three recurrences at once, create this month and the next, and see the tasks.
test('cliente novo: vincula três recorrências e gera dois meses de uma vez', async ({ orgAdminPage: page, request }) => {
  const token = await page.evaluate(() => localStorage.getItem('accessToken'))
  const headers = { authorization: `Bearer ${token}` }
  const me = await page.evaluate(() => JSON.parse(localStorage.getItem('user') ?? '{}') as { id: string })
  const run = String(Date.now() % 1_000_000)

  const departments = (await (await request.get(`${API}/departments`, { headers })).json()) as { id: string; name: string }[]
  const departmentId = departments.find((d) => d.name === 'Geral')!.id
  const titles = ['DAS', 'Folha', 'ISS'].map((t) => `${t} lote ${run}`)
  for (const title of titles) {
    const res = await request.post(`${API}/recurring-templates`, {
      headers,
      data: {
        departmentId, title, periodicity: 'MONTHLY', priority: 'MEDIUM', dueDayOfPeriod: 28, dueMonthAnchor: 1, dueBusinessDayRoll: 'NONE', competenceMonthOffset: 1,
        targetOffsetDays: 0, targetBusinessDayRoll: 'NONE', extraLeadMonths: 0, autoCompleteOnAllActivitiesDone: false, notifyViaWhatsapp: false, notifyViaEmail: false,
        visibleToClient: true, isActive: true, documentRequests: [], documentDeliveries: [],
      },
    })
    expect(res.ok(), await res.text()).toBeTruthy()
  }
  const cities = (await (await request.get(`${API}/municipalities?uf=AL`, { headers })).json()) as { ibgeCode: number; name: string }[]
  const name = `Cliente Lote ${run}`
  const created = await request.post(`${API}/clients`, {
    headers,
    data: {
      clientType: 'PF', name, codigo: `L${run}`, cpf: cpf(run), estado: 'AL', cidade: cities[0].name, ibgeCityCode: cities[0].ibgeCode,
      departments: [{ departmentId, responsibleUserId: me.id }],
      clientUsers: [{ name: 'Contato Lote', email: `lote-${run}@e2e.test`, password: 'Contato@Lote2026', departmentIds: [departmentId] }],
    },
  })
  expect(created.ok(), await created.text()).toBeTruthy()

  await page.goto('/app/clients')
  await page.getByLabel('Buscar clientes').fill(name)
  await page.getByRole('button', { name, exact: true }).click()
  const form = page.getByRole('dialog', { name: 'Editar cliente' })
  await form.getByRole('button', { name: 'Tarefas recorrentes' }).click()
  for (const title of titles) await form.getByRole('checkbox', { name: new RegExp(title) }).check()
  await form.getByRole('button', { name: 'Vincular e gerar (3)' }).click()

  const batch = page.getByRole('dialog', { name: `Tarefas recorrentes de ${name}` })
  await batch.getByRole('button', { name: 'Vincular e gerar 6 tarefas' }).click()
  await expect(batch.getByText('Gerando: 0 de 6')).toBeVisible()

  execFileSync('pnpm', ['exec', 'tsx', '--tsconfig', 'tsconfig.json', 'scripts/e2e/run-recurring-batches.ts'], {
    cwd: API_DIR,
    env: { ...process.env, DATABASE_URL: process.env.DATABASE_URL_TEST, REDIS_URL: process.env.REDIS_URL_E2E ?? 'redis://localhost:6390/1' },
  })
  await expect(batch.getByText('6 tarefas criadas')).toBeVisible()
  await batch.getByRole('button', { name: 'Fechar' }).click()
  await expect(form.getByText(/^Vinculada desde/).first()).toBeVisible()

  const { id: clientId } = (await created.json()) as { id: string }
  const tasks = JSON.stringify(await (await request.get(`${API}/tasks?clientId=${clientId}&scope=all`, { headers })).json())
  for (const title of titles) expect(tasks.split(`"title":"${title}"`).length - 1, title).toBeGreaterThanOrEqual(2)
  await page.goto('/app/settings/recurring-generation')
  await expect(page.getByRole('region', { name: 'Últimas gerações em lote' }).getByText('6 tarefas criadas').first()).toBeVisible()
})

// A valid CPF out of the run number, so the test can run again on the same database
function cpf(seed: string): string {
  const digits = seed.padStart(9, '7').split('').map(Number)
  for (const start of [10, 11]) {
    const rest = (digits.reduce((sum, d, i) => sum + d * (start - i), 0) * 10) % 11
    digits.push(rest === 10 ? 0 : rest)
  }
  return digits.join('')
}
