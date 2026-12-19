import { beforeEach, describe, expect, it, vi } from 'vitest'
import { askDisregardReason, askReconsiderReason, withStatusReason } from './taskReason'

const textMock = vi.fn()
vi.mock('@/components/ui/app-dialogs', () => ({ askText: (o: unknown) => textMock(o) }))

beforeEach(() => textMock.mockReset())

describe('motivo de desconsiderar e reconsiderar', () => {
  it('asks the disregard reason with 5 to 500 characters', async () => {
    textMock.mockResolvedValue('gerada em duplicidade')
    expect(await askDisregardReason()).toBe('gerada em duplicidade')
    expect(textMock).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Desconsiderar tarefa', label: 'Motivo', placeholder: 'Ex.: tarefa gerada em duplicidade', minLength: 5, maxLength: 500,
    }))
  })

  it('asks the reconsider reason with its own title', async () => {
    textMock.mockResolvedValue(null)
    expect(await askReconsiderReason()).toBeNull()
    expect(textMock).toHaveBeenCalledWith(expect.objectContaining({ title: 'Reconsiderar tarefa', minLength: 5, maxLength: 500 }))
  })

  it('withStatusReason sends the disregard reason', async () => {
    textMock.mockResolvedValue('cliente encerrou')
    const call = vi.fn().mockResolvedValue('ok')
    expect(await withStatusReason('OPEN', 'DISREGARDED', call)).toBe('ok')
    expect(call).toHaveBeenCalledWith({ reason: 'cliente encerrou' })
  })

  it('withStatusReason asks the reconsider reason when leaving DISREGARDED', async () => {
    textMock.mockResolvedValue('cliente voltou atrás')
    const call = vi.fn().mockResolvedValue('ok')
    await withStatusReason('DISREGARDED', 'OPEN', call)
    expect(textMock).toHaveBeenCalledWith(expect.objectContaining({ title: 'Reconsiderar tarefa' }))
    expect(call).toHaveBeenCalledWith({ reason: 'cliente voltou atrás' })
  })

  it('cancelling returns null and calls nothing', async () => {
    textMock.mockResolvedValue(null)
    const call = vi.fn()
    expect(await withStatusReason('OPEN', 'DISREGARDED', call)).toBeNull()
    expect(call).not.toHaveBeenCalled()
  })

  it('other changes go straight, without asking', async () => {
    const call = vi.fn().mockResolvedValue('ok')
    expect(await withStatusReason('OPEN', 'STARTED', call)).toBe('ok')
    expect(await withStatusReason('DISREGARDED', 'DISREGARDED', call)).toBe('ok')
    expect(textMock).not.toHaveBeenCalled()
    expect(call).toHaveBeenCalledWith({})
  })
})
