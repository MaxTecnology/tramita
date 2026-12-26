// apps/web/e2e/flows/mobile-width.spec.ts
import { test, expect } from '../fixtures'

const MARGIN = 16 // the page's own side margin on phones

// The narrowest phone still common (320 px) and an ordinary one
for (const width of [320, 390]) {
  test(`Tarefas recorrentes: os botões do topo cabem na tela de ${width}px`, async ({ orgAdminPage: page }) => {
    await page.setViewportSize({ width, height: 800 })
    await page.goto('/app/settings/recurring-templates')
    for (const name of ['Importar planilha', 'Nova tarefa recorrente']) {
      const button = page.getByRole('button', { name })
      await expect(button).toBeVisible({ timeout: 10_000 })
      const box = await button.boundingBox()
      expect(box!.x).toBeGreaterThanOrEqual(MARGIN)
      expect(box!.x + box!.width, name).toBeLessThanOrEqual(width - MARGIN)
    }
  })
}
