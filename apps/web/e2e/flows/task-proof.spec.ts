// apps/web/e2e/flows/task-proof.spec.ts
import type { APIRequestContext, Page } from '@playwright/test'
import { test, expect, loginAndInject } from '../fixtures'

const API = process.env.E2E_API_URL ?? 'http://localhost:3901'

async function adminToken(request: APIRequestContext): Promise<string> {
  const res = await request.post(`${API}/auth/login`, { data: { email: 'admin@g2a.com.br', password: 'G2A@Admin2025' } })
  expect(res.ok()).toBeTruthy()
  return `Bearer ${(await res.json()).accessToken}`
}

// A fresh task in "Processo E2E" (column "Pendente", department "Geral"), created through the API
async function createTask(request: APIRequestContext, auth: string, title: string, assigneeName?: string) {
  const get = async (url: string) => {
    const res = await request.get(`${API}${url}`, { headers: { authorization: auth } })
    expect(res.ok()).toBeTruthy()
    return res.json()
  }
  const boards: { id: string; title: string }[] = await get('/boards')
  const board = boards.find((b) => b.title === 'Processo E2E')!
  const detail: { columns: { id: string; title: string }[] } = await get(`/boards/${board.id}`)
  const column = detail.columns.find((c) => c.title === 'Pendente')!
  const departments: { id: string; name: string }[] = await get('/departments')
  const users: { id: string; name: string }[] = await get('/users/options')
  const assigneeId = assigneeName ? users.find((u) => u.name === assigneeName)!.id : undefined
  const res = await request.post(`${API}/columns/${column.id}/tasks`, {
    headers: { authorization: auth },
    data: { title, departmentId: departments.find((d) => d.name === 'Geral')!.id, ...(assigneeId ? { assigneeId } : {}) },
  })
  expect(res.ok()).toBeTruthy()
  return { boardId: board.id, taskId: (await res.json()).id as string }
}

async function openCard(page: Page, boardId: string, title: string) {
  await page.goto(`/app/board/${boardId}`)
  const card = page.locator('[data-board-card]', { hasText: title })
  await expect(card).toBeVisible({ timeout: 10_000 })
  await card.click()
  return card
}

test('colaborador desconsidera com motivo e vê o cadeado; o admin reconsidera; o histórico guarda os dois motivos', async ({ page, request, browser }) => {
  const auth = await adminToken(request)
  const title = `Prova E2E ${Date.now()}`
  const { boardId } = await createTask(request, auth, title, 'Prova E2E')

  // Member: disregards through the status select, with a reason
  await loginAndInject(page, request, 'prova-e2e@g2a.com.br', 'Equipe@2025')
  const card = await openCard(page, boardId, title)
  await page.getByRole('combobox', { name: 'Status' }).selectOption('DISREGARDED')
  const reasonDialog = page.getByRole('dialog', { name: 'Desconsiderar tarefa' })
  await reasonDialog.getByLabel('Motivo').fill('tarefa gerada em duplicidade')
  await reasonDialog.getByRole('button', { name: 'Desconsiderar' }).click()
  await expect(page.getByText('Tarefa atualizada')).toBeVisible({ timeout: 8_000 })
  await expect(page.getByRole('combobox', { name: 'Status' })).toBeHidden()
  await page.keyboard.press('Escape')
  await expect(card.getByText('Só o administrador reconsidera')).toBeVisible()

  // Admin: reconsiders with a reason
  const adminContext = await browser.newContext()
  const admin = await adminContext.newPage()
  await loginAndInject(admin, request, 'admin@g2a.com.br', 'G2A@Admin2025')
  await openCard(admin, boardId, title)
  await admin.getByRole('button', { name: 'Reconsiderar' }).click()
  const reconsider = admin.getByRole('dialog', { name: 'Reconsiderar tarefa' })
  await reconsider.getByLabel('Motivo').fill('cliente voltou atrás')
  await reconsider.getByRole('button', { name: 'Reconsiderar' }).click()
  await expect(admin.getByText('Tarefa reconsiderada')).toBeVisible({ timeout: 8_000 })

  await admin.getByRole('tab', { name: /Histórico/ }).click()
  await expect(admin.getByText(/motivo: tarefa gerada em duplicidade/)).toBeVisible({ timeout: 8_000 })
  await expect(admin.getByText(/motivo: cliente voltou atrás/)).toBeVisible()
  await adminContext.close()
})

test('admin exclui pelo detalhe uma tarefa nova, sem histórico', async ({ orgAdminPage: page, request }) => {
  const auth = await adminToken(request)
  const title = `Excluir E2E ${Date.now()}`
  const { boardId, taskId } = await createTask(request, auth, title)

  // No notice was sent for it (nothing ever happened to it): the API says it may be deleted
  const actions = await (await request.get(`${API}/tasks/${taskId}/actions`, { headers: { authorization: auth } })).json()
  expect(actions.canDelete).toBe(true)

  await openCard(page, boardId, title)
  await page.getByRole('button', { name: 'Excluir tarefa' }).click()
  const confirm = page.getByRole('dialog', { name: 'Excluir a tarefa?' })
  await expect(confirm.getByText('A tarefa ainda não tem histórico e será excluída. Isso fica registrado.')).toBeVisible()
  await confirm.getByRole('button', { name: 'Excluir' }).click()
  await expect(page.getByText('Tarefa excluída')).toBeVisible({ timeout: 8_000 })
  await expect(page.locator('[data-board-card]', { hasText: title })).toBeHidden()
})
