import { test, expect } from '../fixtures'

// Serial: the office sends its logo → the client sees it in the portal → the office removes it
test.describe.serial('Logo do escritório', () => {
  test('o administrador envia o logo em Configurações', async ({ orgAdminPage: page }) => {
    await page.goto('/app/settings/office-logo')
    await page.getByLabel(/(Enviar|Trocar) logo/).setInputFiles(new URL('../fixtures/office-logo.png', import.meta.url).pathname)
    await expect(page.getByText('Logo salvo')).toBeVisible({ timeout: 10_000 })
    await expect(page.getByRole('button', { name: 'Remover logo' })).toBeVisible()
  })

  test('o cliente vê o logo no portal', async ({ clientPage: page }) => {
    await page.goto('/portal/home')
    const logo = page.getByRole('complementary').locator('img')
    await expect(logo).toBeVisible({ timeout: 10_000 })
    // Visible comes before loaded
    await expect.poll(() => logo.evaluate((i: HTMLImageElement) => i.naturalWidth), { timeout: 10_000 }).toBeGreaterThan(0)
  })

  test('o administrador remove o logo', async ({ orgAdminPage: page }) => {
    await page.goto('/app/settings/office-logo')
    await page.getByRole('button', { name: 'Remover logo' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Remover logo' }).click()
    await expect(page.getByLabel('Enviar logo')).toBeAttached({ timeout: 10_000 })
  })

  test('sem logo, o cliente volta a ver o nome', async ({ clientPage: page }) => {
    // Before the answer there is no logo on screen either: that would prove nothing
    const answer = page.waitForResponse((r) => r.url().endsWith('/portal/office') && r.ok())
    await page.goto('/portal/home')
    const office = (await (await answer).json()) as { name: string; logoUrl: string | null }
    expect(office.logoUrl).toBeNull()
    await expect(page.getByRole('complementary').getByText(office.name).first()).toBeVisible({ timeout: 10_000 })
    await expect(page.getByRole('complementary').getByRole('link', { name: 'Início' })).toBeVisible({ timeout: 10_000 })
    await expect(page.getByRole('complementary').locator('img')).toHaveCount(0)
  })
})
