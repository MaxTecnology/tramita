// apps/web/e2e/flows/password-link.spec.ts
import { test, expect } from '@playwright/test'

// The seed leaves "Convidada E2E" invited to the portal with the link token below
test('the invite link: the person sees what they type, the rules light up, and they land in the portal', async ({ page }) => {
  await page.goto('/senha?token=e2e-convite-token')
  await expect(page.getByRole('heading', { name: 'Olá, Convidada! Crie sua senha' })).toBeVisible()
  // The token leaves the address bar
  await expect(page).toHaveURL(/\/senha$/)

  const field = page.getByLabel('Nova senha')
  await field.fill('abc')
  await page.getByRole('button', { name: 'Mostrar senha' }).click()
  await expect(field).toHaveAttribute('type', 'text')
  await expect(page.getByRole('list', { name: 'O que a senha precisa ter' })).toContainText('3/8')

  await field.fill('Convite@2026')
  await page.getByLabel('Repita a senha').fill('Convite@2026')
  await expect(page.getByText('As senhas são iguais')).toBeVisible()
  await page.getByRole('button', { name: 'Criar senha e entrar' }).click()
  await expect(page).toHaveURL(/\/portal\//, { timeout: 10_000 })

  // The same link does not work twice
  await page.evaluate(() => localStorage.clear())
  await page.goto('/senha?token=e2e-convite-token')
  await expect(page.getByRole('heading', { name: 'Este link não vale mais' })).toBeVisible()
})

test('forgot password: same answer for any e-mail and a way back to login', async ({ page }) => {
  await page.goto('/login')
  await page.getByRole('link', { name: 'Esqueci minha senha' }).click()
  // The login has an "E-mail" field too: wait for the new page before typing
  await expect(page.getByRole('heading', { name: 'Esqueceu a senha?' })).toBeVisible()
  await page.getByLabel('E-mail').fill('ninguem-e2e@nada.com.br')
  await page.getByRole('button', { name: 'Enviar link' }).click()
  await expect(page.getByRole('heading', { name: 'Confira seu e-mail' })).toBeVisible()
  await page.getByRole('link', { name: 'Voltar para o login' }).click()
  await expect(page.getByRole('heading', { name: 'Bem-vindo' })).toBeVisible()
})
