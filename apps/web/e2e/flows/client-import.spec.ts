// apps/web/e2e/flows/client-import.spec.ts
import { readFile } from 'node:fs/promises'
import ExcelJS from 'exceljs'
import { test, expect } from '../fixtures'

// Import by spreadsheet: the office downloads its own template, fills it, sees the preview (ready rows,
// errors, the file of rows with errors) and confirms. No worker runs in the e2e: it stops at "Na fila".
// The seed removes the office imports before each run.
test('importa clientes pela planilha do escritório até a fila', async ({ orgAdminPage: page }) => {
  await page.goto('/app/clients')
  await page.getByRole('link', { name: 'Importar planilha' }).click()
  await expect(page.getByRole('heading', { name: 'Importar clientes' })).toBeVisible()

  const templateDownload = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Baixar modelo' }).click()
  const template = await templateDownload
  expect(template.suggestedFilename()).toBe('modelo-importacao-clientes.xlsx')

  // Fill two valid rows and one with a misspelled city, keeping the template's Meta sheet
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(await readFile(await template.path()))
  const ws = wb.getWorksheet('Clientes')!
  const columnOf = new Map<string, number>()
  ws.getRow(1).eachCell((cell, col) => columnOf.set(String(cell.value), col))
  const run = Date.now() % 1_000_000
  const rows = [
    { code: `IMP-E2E-${run}-1`, cnpj: '41827365000171', city: 'Arapiraca' },
    { code: `IMP-E2E-${run}-2`, cnpj: '52938476000171', city: 'Maceió' },
    { code: `IMP-E2E-${run}-3`, cnpj: '63049587000143', city: 'Maceio Velha' },
  ]
  rows.forEach((r, i) => {
    const values: Record<string, string> = {
      'Código': r.code, 'Nome / Razão social': `Importada E2E ${i + 1}`, 'Tipo (PF/PJ)': 'PJ', 'CNPJ / CPF': r.cnpj,
      CEP: '57312-675', Logradouro: 'Rua da Planilha', 'Número': String(10 + i), Bairro: 'Centro', Cidade: r.city, UF: 'AL',
      'Geral: responsável': 'Admin G2A (admin@g2a.com.br)',
      'Contato do portal: nome': `Contato Planilha ${i + 1}`, 'Contato do portal: e-mail': `planilha-${run}-${i + 1}@cliente-e2e.com`,
    }
    for (const [header, value] of Object.entries(values)) ws.getRow(i + 2).getCell(columnOf.get(header)!).value = value
  })
  const filled = Buffer.from(await wb.xlsx.writeBuffer())

  await page.getByLabel('Planilha preenchida (.xlsx)').setInputFiles({
    name: 'clientes-e2e.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: filled,
  })
  await page.getByRole('button', { name: 'Enviar planilha' }).click()

  const summary = page.getByRole('list', { name: 'Resumo da prévia' })
  await expect(summary.getByRole('listitem').filter({ hasText: 'Prontos' })).toContainText('2')
  await expect(summary.getByRole('listitem').filter({ hasText: 'Com erro' })).toContainText('1')
  await expect(page.getByRole('table', { name: 'Problemas encontrados' })).toContainText('Cidade não encontrada em AL')

  const errorsDownload = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Baixar linhas com erro' }).click()
  expect((await errorsDownload).suggestedFilename()).toBe('linhas-com-erro.xlsx')

  await page.getByRole('button', { name: 'Importar 2 clientes' }).click()
  await expect(page.getByText('Na fila').first()).toBeVisible()
  await expect(page.getByText('0 de 2')).toBeVisible()
})

test('contato cadastrado sem convite aparece como "Convite não enviado"', async ({ orgAdminPage: page }) => {
  await page.goto('/app/settings/client-users')
  const row = page.locator('[data-list-row]').filter({ hasText: 'Sem Convite E2E' })
  await expect(row.getByText('Convite não enviado')).toBeVisible()
  await expect(page.getByRole('status', { name: 'Contatos sem convite' })).toBeVisible()
})
