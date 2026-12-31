import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { MemoryRouter } from 'react-router-dom'
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, expect, it, vi } from 'vitest'
import { Toaster } from 'sonner'
import { api } from '@/lib/api'
import { server } from '@/test/server'
import Notifications from './Notifications'

const API = 'http://localhost:3000'
let saved: Record<string, unknown> | null = null
let preview: string | null = null
let whatsappEnabled = true
let taskMoved = true
let sound: string | null = null

const config = () => ({ whatsappEnabled, taskMoved, slaTargetWarningDays: 3, slaDueCriticalDays: 1, lateClosureThresholdDays: 2, protocolWarningDays: 3, customSlaSoundLabel: sound, maximizebotTokenPreview: preview })

beforeEach(() => {
  saved = null
  preview = 'Bearer abc••••••••wxyz'
  whatsappEnabled = true
  taskMoved = true
  sound = null
  server.use(
    http.get(`${API}/notifications/config`, () => HttpResponse.json(config())),
    http.get(`${API}/notifications/logs`, () => HttpResponse.json([])),
    http.patch(`${API}/notifications/config`, async ({ request }) => {
      saved = await request.json() as Record<string, unknown>
      if (saved.maximizebotToken === null) preview = null
      if (typeof saved.taskMoved === 'boolean') taskMoved = saved.taskMoved
      return HttpResponse.json(config())
    }),
    http.delete(`${API}/notifications/config/sla-sound`, () => { sound = null; return HttpResponse.json({ ok: true }) }),
  )
})

function renderPage() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter><Notifications /><Toaster /></MemoryRouter>
    </QueryClientProvider>,
  )
}
const save = () => userEvent.click(screen.getByRole('button', { name: 'Salvar configurações' }))

it('removes the saved token on save, together with the other changes', async () => {
  renderPage()
  await userEvent.click(await screen.findByRole('switch', { name: 'Tarefa movida' }))
  await userEvent.click(screen.getByRole('button', { name: 'Remover token' }))
  expect(screen.getByText(/será removido ao salvar/i)).toBeInTheDocument()
  expect(saved).toBeNull()
  await save()
  await waitFor(() => expect(saved).toMatchObject({ maximizebotToken: null, taskMoved: false }))
  await waitFor(() => expect(screen.queryByText(/será removido ao salvar/i)).not.toBeInTheDocument())
  expect(screen.queryByRole('button', { name: 'Remover token' })).not.toBeInTheDocument()
})

it('undoing keeps the saved token', async () => {
  renderPage()
  await userEvent.click(await screen.findByRole('button', { name: 'Remover token' }))
  await userEvent.click(screen.getByRole('button', { name: 'Desfazer' }))
  await save()
  await waitFor(() => expect(saved).not.toBeNull())
  expect(saved).not.toHaveProperty('maximizebotToken')
})

it('an empty field keeps the saved token: the screen never shows it to type again', async () => {
  renderPage()
  const field = await screen.findByLabelText('Bearer Token')
  await userEvent.type(field, 'Bearer x')
  await userEvent.clear(field)
  await save()
  await waitFor(() => expect(saved).not.toBeNull())
  expect(saved).not.toHaveProperty('maximizebotToken')
})

it('the token can be removed with WhatsApp turned off', async () => {
  whatsappEnabled = false
  renderPage()
  const button = await screen.findByRole('button', { name: 'Remover token' })
  // jsdom loads no CSS: outside the block that ignores clicks while the channel is off
  expect(screen.getByLabelText('Bearer Token').closest('.pointer-events-none')).not.toBeNull()
  expect(button.closest('.pointer-events-none')).toBeNull()
  await userEvent.click(button)
  await save()
  await waitFor(() => expect(saved).toMatchObject({ maximizebotToken: null }))
})

it('sends only what changed, so another admin\'s choices are not undone', async () => {
  renderPage()
  await userEvent.click(await screen.findByRole('switch', { name: 'Tarefa movida' }))
  await save()
  await waitFor(() => expect(saved).toEqual({ taskMoved: false }))
  expect(screen.getByRole('switch', { name: 'Tarefa movida' })).toHaveAttribute('aria-checked', 'false')
})

it('removing the office sound keeps the changes not saved yet', async () => {
  sound = 'alerta.mp3'
  renderPage()
  await userEvent.click(await screen.findByRole('switch', { name: 'Tarefa movida' }))
  await userEvent.click(screen.getByRole('button', { name: 'Remover' }))
  await waitFor(() => expect(screen.queryByText('alerta.mp3')).not.toBeInTheDocument())
  expect(screen.getByRole('switch', { name: 'Tarefa movida' })).toHaveAttribute('aria-checked', 'false')
})

it('an erased or impossible number of days is not saved as if it were fine', async () => {
  renderPage()
  const days = await screen.findByLabelText('Aviso de meta (dias antes)')
  await userEvent.clear(days)
  expect(days).toHaveValue(null)
  await save()
  expect(await screen.findByText('Use um número inteiro de 0 a 90.')).toBeInTheDocument()
  await userEvent.type(days, '91')
  await save()
  expect(saved).toBeNull()
  await userEvent.clear(days)
  await userEvent.type(days, '5')
  expect(screen.queryByText('Use um número inteiro de 0 a 90.')).not.toBeInTheDocument()
  await save()
  await waitFor(() => expect(saved).toEqual({ slaTargetWarningDays: 5 }))
})

it('while a new token is typed there is nothing to remove: it replaces the saved one', async () => {
  renderPage()
  await userEvent.type(await screen.findByLabelText('Bearer Token'), 'Bearer novo')
  expect(screen.queryByRole('button', { name: 'Remover token' })).not.toBeInTheDocument()
  expect(screen.getByText(/substitui o salvo/i)).toBeInTheDocument()
})

it('a switch turned off and on again is not sent', async () => {
  renderPage()
  const moved = await screen.findByRole('switch', { name: 'Tarefa movida' })
  await userEvent.click(moved)
  await userEvent.click(moved)
  await userEvent.click(screen.getByRole('switch', { name: 'Habilitar WhatsApp' }))
  await save()
  await waitFor(() => expect(saved).toEqual({ whatsappEnabled: false }))
})

it('the removal cannot be undone while it is being saved', async () => {
  let release = () => {}
  const held = new Promise<void>((resolve) => { release = resolve })
  server.use(http.patch(`${API}/notifications/config`, async () => { await held; preview = null; return HttpResponse.json(config()) }))
  renderPage()
  await userEvent.click(await screen.findByRole('button', { name: 'Remover token' }))
  await save()
  expect(screen.getByRole('button', { name: 'Desfazer' })).toBeDisabled()
  release()
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Desfazer' })).not.toBeInTheDocument())
})

it('a switch put back does not undo what another admin chose meanwhile', async () => {
  sound = 'alerta.mp3'
  renderPage()
  const moved = await screen.findByRole('switch', { name: 'Tarefa movida' })
  await userEvent.click(moved)
  await userEvent.click(moved)
  taskMoved = false // the other admin
  await userEvent.click(screen.getByRole('button', { name: 'Remover' })) // reads the settings again
  await waitFor(() => expect(moved).toHaveAttribute('aria-checked', 'false'))
})

it('says why the API refused to save', async () => {
  server.use(http.patch(`${API}/notifications/config`, () => HttpResponse.json({ message: 'Não foi possível guardar o token com segurança.' }, { status: 503 })))
  renderPage()
  await userEvent.type(await screen.findByLabelText('Bearer Token'), 'Bearer novo')
  await save()
  expect(await screen.findByText('Não foi possível guardar o token com segurança.')).toBeInTheDocument()
  expect(screen.getByLabelText('Bearer Token')).toHaveValue('Bearer novo')
})

it('nothing can be changed while saving, so no change is lost or left behind', async () => {
  let release = () => {}
  const gate = new Promise<void>((resolve) => { release = resolve })
  server.use(http.patch(`${API}/notifications/config`, async () => { await gate; taskMoved = false; return HttpResponse.json(config()) }))
  renderPage()
  const moved = await screen.findByRole('switch', { name: 'Tarefa movida' })
  const fields = [moved, screen.getByLabelText('Aviso de meta (dias antes)'), screen.getByLabelText('Bearer Token')]
  await userEvent.click(moved)
  await save()
  fields.forEach((field) => expect(field).toBeDisabled())
  await userEvent.click(moved)
  expect(moved).toHaveAttribute('aria-checked', 'false')
  release()
  await waitFor(() => fields.forEach((field) => expect(field).toBeEnabled()))
  expect(moved).toHaveAttribute('aria-checked', 'false')
})

it('saved but the answer was lost: locked until the settings are read again, and nothing is left behind', async () => {
  let release = () => {}
  const gate = new Promise<void>((resolve) => { release = resolve })
  const sent: unknown[] = []
  renderPage()
  const moved = await screen.findByRole('switch', { name: 'Tarefa movida' })
  server.use(
    http.get(`${API}/notifications/config`, async () => { await gate; return HttpResponse.json(config()) }),
    http.patch(`${API}/notifications/config`, async ({ request }) => {
      sent.push(await request.json())
      taskMoved = false
      preview = null
      return sent.length === 1 ? HttpResponse.json({ message: 'Falhou' }, { status: 502 }) : HttpResponse.json(config())
    }),
  )
  await userEvent.click(moved)
  await userEvent.click(screen.getByRole('button', { name: 'Remover token' }))
  await save()
  await screen.findByText('Falhou')
  expect(moved).toBeDisabled()
  release()
  await waitFor(() => expect(moved).toBeEnabled())
  await userEvent.click(moved) // on again: a real change over what was saved
  await save()
  await waitFor(() => expect(sent).toEqual([{ taskMoved: false, maximizebotToken: null }, { taskMoved: true }]))
})

it('a change stays even if another admin made the same one and then undid it', async () => {
  const reread = () => window.dispatchEvent(new Event('visibilitychange'))
  renderPage()
  const moved = await screen.findByRole('switch', { name: 'Tarefa movida' })
  await userEvent.click(moved)
  taskMoved = false
  sound = 'a.mp3'
  reread()
  await screen.findByText('a.mp3')
  await userEvent.click(screen.getByRole('switch', { name: 'Tarefa criada' }))
  taskMoved = true
  sound = 'b.mp3'
  reread()
  await screen.findByText('b.mp3')
  expect(moved).toHaveAttribute('aria-checked', 'false')
})

it('saved but the answer and the new reading were lost: locked until the settings are read, keeping what another admin chose', async () => {
  const sent: unknown[] = []
  let down = true
  renderPage()
  const moved = await screen.findByRole('switch', { name: 'Tarefa movida' })
  server.use(
    http.get(`${API}/notifications/config`, () => (down ? HttpResponse.json({}, { status: 502 }) : HttpResponse.json(config()))),
    http.patch(`${API}/notifications/config`, async ({ request }) => { sent.push(await request.json()); return HttpResponse.json({ message: 'Falhou' }, { status: 502 }) }),
  )
  await userEvent.click(moved)
  await save()
  await screen.findByText('Falhou')
  const retry = await screen.findByRole('button', { name: 'Tentar de novo' })
  expect(moved).toBeDisabled()
  expect(screen.getByLabelText('Bearer Token')).toBeDisabled()
  down = false
  taskMoved = false // it had been saved
  await userEvent.click(retry)
  await waitFor(() => expect(moved).toBeEnabled())
  expect(moved).toHaveAttribute('aria-checked', 'false')
  taskMoved = true // another admin, after that
  sound = 'alerta.mp3'
  expect(screen.queryByRole('button', { name: 'Tentar de novo' })).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('switch', { name: 'Habilitar WhatsApp' }))
  await save()
  await waitFor(() => expect(sent).toHaveLength(2))
  expect(sent[1]).toEqual({ whatsappEnabled: false }) // the choice already saved is not sent again
})

it('offline after the save, the new reading waits for the network: still locked, never confirmed with the old settings', async () => {
  renderPage()
  const moved = await screen.findByRole('switch', { name: 'Tarefa movida' })
  server.use(http.patch(`${API}/notifications/config`, () => { onlineManager.setOnline(false); return HttpResponse.json({ message: 'Falhou' }, { status: 502 }) }))
  try {
    await userEvent.click(moved)
    await save()
    expect(await screen.findByRole('button', { name: 'Tentar de novo' })).toBeInTheDocument()
    expect(moved).toBeDisabled()
  } finally { onlineManager.setOnline(true) }
})

it('reading the settings ends too: without a limit, the form would stay locked with no way out', async () => {
  const get = vi.spyOn(api, 'get')
  renderPage()
  await screen.findByRole('switch', { name: 'Tarefa movida' })
  expect(get).toHaveBeenCalledWith('/notifications/config', expect.objectContaining({ timeout: expect.any(Number) }))
  get.mockRestore()
})
