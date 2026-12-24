import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { server } from '@/test/server'
import type { TaskUpdatePreview, TaskUpdateRow } from '@/types'
import type { TaskUpdateTarget } from '@/hooks/useRecurringBatches'
import { TaskUpdateDialog } from './TaskUpdateDialog'

const API = 'http://localhost:3000'
const row = (taskId: string, clientName: string, group: TaskUpdateRow['group'], extra: Partial<TaskUpdateRow> = {}): TaskUpdateRow => ({
  taskId, clientName, group, title: 'DAS', duePeriod: '2027-02', movements: [], notes: [], changes: [{ field: 'Vencimento', before: '10/02/2027', after: '15/02/2027' }], ...extra,
})
const CLEAN = row('t1', 'ACME', 'CLEAN')
const MOVED = row('t2', 'Beta', 'MOVED', { movements: ['conversa', 'documento'] })
const preview = (rows: TaskUpdateRow[], extra: Partial<TaskUpdatePreview> = {}): TaskUpdatePreview => {
  const count = (g: TaskUpdateRow['group']) => rows.filter((r) => r.group === g).length
  return { planHash: 'h1', withoutRecord: 0, adjustable: count('MOVED'), noticeReach: 'ALL', rows, counts: { CLEAN: count('CLEAN'), MOVED: count('MOVED'), CLOSED: 0, EQUAL: 0, BLOCKED: count('BLOCKED') }, ...extra }
}
let asked: unknown[] = []
let sent: Record<string, unknown>[] = []
const onClose = vi.fn()

function open(answer: TaskUpdatePreview, target: TaskUpdateTarget = { templateId: 'r1' }, start: () => Response = () => HttpResponse.json({ batchId: 'b1' }, { status: 202 })) {
  const url = 'taskId' in target ? `${API}/tasks/${target.taskId}/model-update` : `${API}/recurring-templates/r1/task-updates`
  server.use(
    http.post(`${url}/preview`, async ({ request }) => { asked.push(await request.json()); return HttpResponse.json(answer) }),
    http.post(url, async ({ request }) => { sent.push((await request.json()) as Record<string, unknown>); return start() }),
    http.get(`${API}/recurring-templates/batches/b1`, () => HttpResponse.json({
      id: 'b1', kind: 'UPDATE', status: 'DONE', createdAt: '2027-01-10T12:00:00Z', finishedAt: null, createdBy: 'Ana', total: 3, created: 1, exists: 0, updated: 1, moved: 1, failed: 0, pending: 0,
      failures: [{ templateTitle: 'DAS', clientName: 'Gama', duePeriod: '2027-02', errorMessage: 'Teve movimentação e não foi apagada' }],
    })),
  )
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TaskUpdateDialog title="Atualizar" target={target} {...('taskId' in target ? {} : { month: '2027-02' })} onClose={onClose} />
    </QueryClientProvider>,
  )
}
beforeEach(() => { asked = []; sent = []; onClose.mockReset() })

describe('several tasks', () => {
  it('shows what each one has and would change; adjusting comes chosen and nobody is told', async () => {
    open(preview([MOVED, CLEAN]))
    expect(await screen.findByText('Tem conversa, documento')).toBeInTheDocument()
    expect(screen.getAllByText('Vencimento: 10/02/2027 → 15/02/2027')).toHaveLength(2)
    expect(screen.getByRole('radio', { name: /Ajustar a própria tarefa/ })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: /Avisar os clientes/ })).not.toBeChecked()
    await userEvent.click(screen.getByRole('button', { name: 'Atualizar 2 tarefas' }))
    await waitFor(() => expect(sent).toEqual([{ months: ['2027-02'], planHash: 'h1', movedAction: 'ADJUST', perTask: [], overwriteText: false, notifyClients: false }]))
    expect(await screen.findByText('1 tarefa ajustada, 1 tarefa gerada de novo, 1 ficou como estava')).toBeInTheDocument()
    expect(screen.getByText('Teve movimentação e não foi apagada')).toBeInTheDocument()
  })

  it('replacing asks the reason and says the documents are asked again', async () => {
    open(preview([MOVED]))
    await userEvent.click(await screen.findByRole('radio', { name: /Desconsiderar e gerar outra/ }))
    expect(screen.getByText(/será pedido de novo/)).toBeInTheDocument()
    expect(screen.queryByRole('checkbox', { name: /Avisar os clientes/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Atualizar 1 tarefa' })).toBeDisabled()
    await userEvent.type(screen.getByLabelText('Motivo para desconsiderar'), 'Vencimento errado')
    await userEvent.click(screen.getByRole('button', { name: 'Atualizar 1 tarefa' }))
    await waitFor(() => expect(sent).toEqual([expect.objectContaining({ movedAction: 'REPLACE', reason: 'Vencimento errado' })]))
  })

  it('each one may be left out or have its own choice', async () => {
    open(preview([MOVED, CLEAN]))
    await userEvent.click(await screen.findByRole('checkbox', { name: /ACME/ }))
    await userEvent.selectOptions(screen.getByRole('combobox', { name: /Beta/ }), 'KEEP')
    expect(screen.getByRole('button', { name: 'Nada a atualizar' })).toBeDisabled()
    await userEvent.selectOptions(screen.getByRole('combobox', { name: /Beta/ }), '')
    await userEvent.click(screen.getByRole('button', { name: 'Atualizar 1 tarefa' }))
    await waitFor(() => expect(sent).toEqual([expect.objectContaining({ perTask: [{ taskId: 't1', action: 'KEEP' }] })]))
  })

  it('old tasks: the text of the model only when asked, with a new preview', async () => {
    open(preview([MOVED], { withoutRecord: 1 }))
    await userEvent.click(await screen.findByRole('checkbox', { name: /Atualizar também título/ }))
    await waitFor(() => expect(asked).toEqual([{ months: ['2027-02'], overwriteText: false }, { months: ['2027-02'], overwriteText: true }]))
  })

  it('notices off: cannot be asked, and says why; only with documents: says who', async () => {
    open(preview([MOVED], { noticeReach: 'NONE' }))
    expect(await screen.findByRole('checkbox', { name: /Avisar os clientes.*Ninguém receberia/ })).toBeDisabled()
  })

  it('beyond the listed ones, counts only what has something to adjust', async () => {
    const many = preview([MOVED], { adjustable: 3 })
    open({ ...many, counts: { ...many.counts, MOVED: 10 } })
    expect(await screen.findByRole('button', { name: 'Atualizar 3 tarefas' })).toBeEnabled()
  })

  it('no month: nothing to confirm; something changed meanwhile: looks again', async () => {
    open(preview([CLEAN]), { templateId: 'r1' }, () => HttpResponse.json({ message: 'Algo mudou depois da prévia.' }, { status: 409 }))
    await userEvent.click(await screen.findByRole('button', { name: 'Atualizar 1 tarefa' }))
    await waitFor(() => expect(asked).toHaveLength(2))
    await userEvent.click(screen.getByRole('checkbox', { name: 'fevereiro de 2027' }))
    expect(screen.getByText('Marque ao menos um mês.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Nada a atualizar' })).toBeDisabled()
  })
})

describe('one task', () => {
  it('with history: two choices, no list; done at once', async () => {
    open(preview([MOVED]), { taskId: 't2' }, () => HttpResponse.json({ result: 'UPDATED', taskId: 't2' }))
    const box = within(await screen.findByRole('region', { name: 'Prévia' }))
    expect(box.getAllByRole('radio')).toHaveLength(2)
    expect(box.queryByRole('combobox')).not.toBeInTheDocument()
    await userEvent.click(box.getByRole('checkbox', { name: /Avisar o cliente/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Atualizar tarefa' }))
    await waitFor(() => expect(onClose).toHaveBeenCalledWith(true))
    expect(sent).toEqual([{ planHash: 'h1', movedAction: 'ADJUST', overwriteText: false, notifyClients: true }])
  })

  it('blocked: says why', async () => {
    open(preview([row('t3', 'Gama', 'BLOCKED', { changes: [], reason: 'O modelo está inativo' })]), { taskId: 't3' })
    expect(await screen.findByRole('alert')).toHaveTextContent('O modelo está inativo')
    expect(screen.getByRole('button', { name: 'Nada a atualizar' })).toBeDisabled()
  })
})
