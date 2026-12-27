import { test, expect, type Page } from '@playwright/test'

// The seed leaves Ana as a client of two offices, with the same e-mail and password
async function signIn(page: Page) {
  await page.goto('/login')
  await page.getByLabel('E-mail').fill('dois-escritorios@exemplo.com.br')
  await page.getByLabel('Senha', { exact: true }).fill('Mesma@2026')
  await page.getByRole('button', { name: 'Entrar' }).click()
  await expect(page.getByRole('heading', { name: 'Escolha a contabilidade' })).toBeVisible()
}

test('a client of two offices picks which one to enter', async ({ page }) => {
  await signIn(page)
  await page.getByRole('button', { name: /Meridiano Contabilidade/ }).click()
  await expect(page).toHaveURL(/\/portal/, { timeout: 10_000 })
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('user') ?? '{}').orgName)).toBe('Meridiano Contabilidade')
})
