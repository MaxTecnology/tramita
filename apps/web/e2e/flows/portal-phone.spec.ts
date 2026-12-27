import { test, expect } from '../fixtures'

const PAGES = ['home', 'documents', 'send', 'conversations', 'board', 'requests', 'notifications', 'profile', 'more']

test.describe('Portal no celular', () => {
  for (const width of [320, 390]) {
    test(`nenhuma página passa da largura de ${width}px`, async ({ clientPage: page }) => {
      await page.setViewportSize({ width, height: 800 })
      for (const path of PAGES) {
        await page.goto(`/portal/${path}`)
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 10_000 })
        await expect(page.getByText(/^Carregando/)).toHaveCount(0) // not networkidle: the bell keeps a stream open
        const over = await page.evaluate(() => Math.max(...[document.documentElement, document.querySelector('main')!].map((e) => e.scrollWidth - e.clientWidth)))
        expect(over, path).toBeLessThanOrEqual(0)
      }
    })
  }

  test('o que não cabe na barra de baixo está em Mais, e os filtros abrem em Documentos', async ({ clientPage: page }) => {
    await page.setViewportSize({ width: 390, height: 800 })
    await page.goto('/portal/home')
    const bar = page.getByRole('navigation', { name: 'Principal' })
    for (const name of [/^Início/, /^Documentos/, /^Enviar/, /^Conversas/, /^Mais/]) await expect(bar.getByRole('link', { name })).toBeVisible({ timeout: 10_000 })

    await bar.getByRole('link', { name: /^Mais/ }).click()
    await page.getByRole('link', { name: /Processos/ }).click()
    await expect(page.getByRole('link', { name: /Processo E2E/ })).toBeVisible({ timeout: 10_000 })

    await bar.getByRole('link', { name: /^Documentos/ }).click()
    await expect(page.getByLabel('Competência')).toBeHidden()
    await page.getByRole('button', { name: /^Filtros/ }).click()
    await expect(page.getByLabel('Competência')).toBeVisible()

    await bar.getByRole('link', { name: /^Mais/ }).click()
    await page.getByRole('button', { name: 'Sair' }).click()
    await expect(page).toHaveURL(/\/login/, { timeout: 10_000 })
  })
})
