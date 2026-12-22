// apps/web/e2e/flows/template-import.spec.ts
import { readFile } from 'node:fs/promises'
import ExcelJS from 'exceljs'
import type { Page } from '@playwright/test'
import { test, expect } from '../fixtures'

// Import of recurring tasks and OS models: the office downloads its own template, fills one monthly task
// (with a state due day and a delivered document) and one OS, sees the preview with the next date,
// confirms and opens what was created. Sending the same sheet again skips both names.
// Names carry the run number: what an import creates stays in the e2e database.

async function send(page: Page, buffer: Buffer) {
  await page.getByLabel('Planilha preenchida (.xlsx)').setInputFiles({
    name: 'tarefas-e2e.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer,
  })
  await page.getByRole('button', { name: 'Enviar planilha' }).click()
}

function fill(ws: ExcelJS.Worksheet, rows: Record<string, string>[]) {
  const columnOf = new Map<string, number>()
  ws.getRow(1).eachCell((cell, col) => columnOf.set(String(cell.value), col))
  rows.forEach((row, i) => {
    for (const [header, value] of Object.entries(row)) {
      const col = columnOf.get(header)
      if (!col) throw new Error(`Coluna ${header} não está na aba ${ws.name}`)
      ws.getRow(i + 2).getCell(col).value = value
    }
  })
}

test('importa tarefa recorrente e modelo de OS pela planilha', async ({ orgAdminPage: page }) => {
  await page.goto('/app/settings/recurring-templates')
  await page.getByRole('button', { name: 'Importar planilha' }).click()
  await expect(page.getByRole('heading', { name: 'Importar tarefas e OS' })).toBeVisible()

  const templateDownload = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Baixar modelo' }).click()
  const template = await templateDownload
  expect(template.suggestedFilename()).toBe('modelo-importacao-tarefas-os.xlsx')

  const run = Date.now() % 1_000_000
  const task = `ICMS E2E ${run}`
  const os = `Abertura E2E ${run}`
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(await readFile(await template.path()))
  fill(wb.getWorksheet('Recorrentes')!, [{ 'Nome*': task, 'Departamento*': 'Geral', 'Periodicidade*': 'Mensal', 'Dia do vencimento*': '20' }])
  fill(wb.getWorksheet('OS')!, [{ 'Nome*': os, 'Departamento*': 'Geral' }])
  fill(wb.getWorksheet('Vencimento local')!, [{ 'Tarefa*': task, UF: 'SP', 'Dia do vencimento*': '10' }])
  fill(wb.getWorksheet('Documentos')!, [{ 'Tarefa ou OS*': task, 'Tipo*': 'Entregue', 'Documento*': 'Guia do ICMS' }])
  const filled = Buffer.from(await wb.xlsx.writeBuffer())

  await send(page, filled)

  const summary = page.getByRole('list', { name: 'Resumo da prévia' })
  await expect(summary.getByRole('listitem').filter({ hasText: 'Tarefas a criar' })).toContainText('1')
  await expect(summary.getByRole('listitem').filter({ hasText: 'OS a criar' })).toContainText('1')
  await expect(summary.getByRole('listitem').filter({ hasText: 'Com erro' })).toContainText('0')
  const recurring = page.getByRole('region', { name: 'Aba Recorrentes' })
  await expect(recurring.getByText(/^SP: vence \d{2}\/\d{2}\/\d{4} · competência/)).toBeVisible()
  await expect(recurring.getByText(/^demais locais: vence \d{2}\/\d{2}\/\d{4} · competência/)).toBeVisible()

  await page.getByRole('button', { name: 'Importar 1 tarefa e 1 OS' }).click()
  await expect(page.getByRole('link', { name: os })).toHaveAttribute('href', /\/app\/settings\/os-models\/.+\/edit$/)
  const history = page.getByRole('list', { name: 'Importações anteriores' })
  await expect(history.locator('[data-list-row]').first()).toContainText('Importada')

  await page.getByRole('link', { name: task }).click()
  await expect(page).toHaveURL(/\/app\/settings\/recurring-templates\/.+\/manage$/)
  await expect(page.getByText(task).first()).toBeVisible()

  // Same sheet again: both names already exist, nothing to import
  await page.goto('/app/settings/template-import')
  await send(page, filled)
  await expect(summary.getByRole('listitem').filter({ hasText: 'Puladas (já existem)' })).toContainText('2')
  await expect(page.getByRole('region', { name: 'Aba Recorrentes' }).getByText('Pulada (já existe)')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Aba OS' }).getByText('Pulada (já existe)')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Nada para importar' })).toBeDisabled()
})
