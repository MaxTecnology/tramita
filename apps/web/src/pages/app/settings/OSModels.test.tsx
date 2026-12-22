import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it } from 'vitest'
import { server } from '@/test/server'
import type { OSModel } from '@/types'
import OSModels from './OSModels'

const API = 'http://localhost:3000'
const MODELS: OSModel[] = [{
  id: 'm1', name: 'Abertura de empresa', description: null, departmentId: 'd1', priority: 'MEDIUM', visibleToClient: true,
  requiresCompetence: false, deadlineBusinessDays: null, autoCompleteOnAllDelivered: false,
  usableStandalone: true, usableInProcess: false, isActive: true, documentRequests: [], documentDeliveries: [],
}]

function renderPage() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/app/settings/os-models']}>
        <Routes>
          <Route path="/app/settings/os-models" element={<OSModels />} />
          <Route path="/app/settings/template-import" element={<p>tela de importação</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  server.use(http.get(`${API}/os-models`, () => HttpResponse.json(MODELS)))
})

describe('lista de modelos de OS', () => {
  it('lists the models', async () => {
    renderPage()
    expect(await screen.findByText('Abertura de empresa')).toBeInTheDocument()
  })

  it('"Importar planilha" opens the import of tasks and OS', async () => {
    renderPage()
    await userEvent.click(await screen.findByRole('button', { name: 'Importar planilha' }))
    expect(await screen.findByText('tela de importação')).toBeInTheDocument()
  })
})
