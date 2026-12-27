import { test, expect } from '../fixtures'

// Serial: the office sends its logo → the client sees it in the portal → the office removes it
test.describe.serial('Logo do escritório', () => {
  test('o administrador envia o logo em Configurações', async ({ orgAdminPage: page }) => {
    await page.goto('/app/settings/office-logo')
    await page.getByLabel('Enviar logo').setInputFiles(new URL('../fixtures/office-logo.png', import.meta.url).pathname)
    await expect(page.getByText('Logo salvo')).toBeVisible({ timeout: 10_000 })
    await expect(page.getByRole('button', { name: 'Remover logo' })).toBeVisible()
  })

  test('o cliente vê o logo no portal', async ({ clientPage: page }) => {
    await page.goto('/portal/home')
    const logo = page.getByRole('complementary').getByRole('img').first()
    await expect(logo).toBeVisible({ timeout: 10_000 })
    expect(await logo.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0)
  })

  test('removido, volta o nome', async ({ orgAdminPage: page, clientPage }) => {
    await page.goto('/app/settings/office-logo')
    await page.getByRole('button', { name: 'Remover logo' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Remover logo' }).click()
    await expect(page.getByLabel('Enviar logo')).toBeAttached({ timeout: 10_000 })
    await clientPage.goto('/portal/home')
    await expect(clientPage.getByRole('complementary').getByRole('link', { name: 'Início' })).toBeVisible({ timeout: 10_000 })
    await expect(clientPage.getByRole('complementary').locator('img')).toHaveCount(0)
  })
})
