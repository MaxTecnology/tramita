import { test, expect } from '../fixtures'

// The batch of portal invites: choose who, follow the progress, pause, continue and cancel. No worker runs
// in the e2e, so nothing is sent. The seed removes the office's batches before each run.
test('envia convites em lote, acompanha, pausa e cancela', async ({ orgAdminPage: page }) => {
  await page.goto('/app/settings/client-users')
  await page.getByRole('status', { name: 'Contatos sem convite' }).getByRole('button', { name: 'Enviar convites' }).click()
  const dialog = page.getByRole('dialog', { name: 'Enviar convites' })
  await expect(dialog.getByText(/Começa .* e termina/)).toBeVisible()
  await dialog.getByRole('button', { name: /^Enviar para \d+ contatos?$/ }).click()

  const running = page.getByRole('region', { name: 'Enviando convites' })
  await expect(running).toContainText(/0 de \d+ enviados/)
  const row = page.locator('[data-list-row]').filter({ hasText: 'Sem Convite E2E' })
  await expect(row.getByText('Convite na fila')).toBeVisible()
  await expect(page.getByRole('status', { name: 'Contatos sem convite' })).toHaveCount(0)

  await running.getByRole('button', { name: 'Pausar' }).click()
  const paused = page.getByRole('region', { name: 'Envio de convites pausado' })
  await expect(paused).toContainText('Ninguém recebe até você continuar o envio.')
  await paused.getByRole('button', { name: 'Continuar' }).click()

  await running.getByRole('button', { name: 'Cancelar' }).click()
  await page.getByRole('dialog', { name: 'Cancelar o envio de convites?' }).getByRole('button', { name: 'Cancelar envio' }).click()
  await expect(running).toHaveCount(0)
  await expect(row.getByText('Convite não enviado')).toBeVisible()
})
