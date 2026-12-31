import { http, HttpResponse } from 'msw'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { server } from '@/test/server'
import { waitsForAnotherOS } from '@/lib/os'
import { changeTaskStatus } from './tasksStatusChange'
import type { Task } from '@/types'

const API = 'http://localhost:3000'
const choiceMock = vi.fn()
const textMock = vi.fn()
vi.mock('@/components/ui/app-dialogs', () => ({ askChoice: (o: unknown) => choiceMock(o), askText: (o: unknown) => textMock(o) }))

let sent: Record<string, unknown>[] = []
beforeEach(() => {
  sent = []
  choiceMock.mockReset()
  textMock.mockReset()
  server.use(
    http.get(`${API}/delay-reasons`, () => HttpResponse.json([{ id: 'r1', name: 'Cliente atrasou', isActive: true, requiresNote: false }])),
    http.patch(`${API}/tasks/t1`, async ({ request }) => {
      const body = (await request.json()) as Record<string, unknown>
      sent.push(body)
      if (body.status === 'DONE' && !body.delayReasonId) return HttpResponse.json({ message: 'Informe o motivo do atraso' }, { status: 422 })
      return HttpResponse.json({ id: 't1', ...body })
    }),
  )
})

describe('mudar status pelo Kanban', () => {
  it('finishing a late OS asks the reason and sends it, like the task panel', async () => {
    choiceMock.mockResolvedValue({ value: 'r1' })
    expect(await changeTaskStatus('t1', 'OPEN', 'DONE')).toBe(true)
    expect(sent).toEqual([{ status: 'DONE' }, { status: 'DONE', delayReasonId: 'r1' }])
  })

  it('giving up the reason changes nothing', async () => {
    choiceMock.mockResolvedValue(null)
    expect(await changeTaskStatus('t1', 'OPEN', 'DONE')).toBe(false)
    expect(sent).toEqual([{ status: 'DONE' }])
  })

  it('other statuses go straight', async () => {
    expect(await changeTaskStatus('t1', 'OPEN', 'STARTED')).toBe(true)
    expect(choiceMock).not.toHaveBeenCalled()
  })

  it('changeTaskStatus to DISREGARDED asks the reason and sends it; cancelling returns false and sends nothing', async () => {
    textMock.mockResolvedValueOnce('gerada em duplicidade')
    expect(await changeTaskStatus('t1', 'OPEN', 'DISREGARDED')).toBe(true)
    expect(sent).toEqual([{ status: 'DISREGARDED', reason: 'gerada em duplicidade' }])
    expect(textMock).toHaveBeenCalledWith(expect.objectContaining({ title: 'Desconsiderar tarefa' }))

    textMock.mockResolvedValueOnce(null)
    expect(await changeTaskStatus('t1', 'OPEN', 'DISREGARDED')).toBe(false)
    expect(sent).toHaveLength(1)
  })

  it('changeTaskStatus from DISREGARDED asks the reconsider reason', async () => {
    textMock.mockResolvedValueOnce('cliente voltou atrás')
    expect(await changeTaskStatus('t1', 'DISREGARDED', 'OPEN')).toBe(true)
    expect(textMock).toHaveBeenCalledWith(expect.objectContaining({ title: 'Reconsiderar tarefa' }))
    expect(sent).toEqual([{ status: 'OPEN', reason: 'cliente voltou atrás' }])
  })

  it('reconsidering straight to DONE asks the reason and still handles the delay reason', async () => {
    textMock.mockResolvedValueOnce('cliente voltou atrás')
    choiceMock.mockResolvedValue({ value: 'r1' })
    expect(await changeTaskStatus('t1', 'DISREGARDED', 'DONE')).toBe(true)
    expect(sent).toEqual([{ status: 'DONE', reason: 'cliente voltou atrás' }, { status: 'DONE', reason: 'cliente voltou atrás', delayReasonId: 'r1' }])
  })

  it('an OS waiting for another one cannot change status (it starts when released)', () => {
    const base = { status: 'OPEN', osModelId: 'm1', releasedAt: null } as Pick<Task, 'status' | 'osModelId' | 'releasedAt'>
    expect(waitsForAnotherOS(base)).toBe(true)
    expect(waitsForAnotherOS({ ...base, releasedAt: '2026-11-01' })).toBe(false)
    expect(waitsForAnotherOS({ ...base, osModelId: null })).toBe(false)
    expect(waitsForAnotherOS({ ...base, status: 'DONE' })).toBe(false)
  })
})
