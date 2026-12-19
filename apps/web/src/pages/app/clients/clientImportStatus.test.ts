import { describe, expect, it } from 'vitest'
import { importProgress, importStatusLabel, invitesToast, isImportRunning } from './clientImportStatus'

describe('clientImportStatus', () => {
  it('importStatusLabel maps every status', () => {
    expect(importStatusLabel('PREVIEW')).toBe('Prévia')
    expect(importStatusLabel('QUEUED')).toBe('Na fila')
    expect(importStatusLabel('RUNNING')).toBe('Importando')
    expect(importStatusLabel('DONE')).toBe('Concluída')
    expect(importStatusLabel('FAILED')).toBe('Falhou')
  })

  it('progress counts only the rows the worker handled (errors found in the preview are not progress)', () => {
    // 10 rows: 7 ready, 1 skipped, 2 with errors in the preview; the worker created 4 and refused 1
    expect(importProgress({ total: 10, ready: 7, skipped: 1, error: 3, created: 4 })).toEqual({ done: 5, of: 7 })
    expect(importProgress({ total: 300, ready: 300, skipped: 0, error: 0, created: 120 })).toEqual({ done: 120, of: 300 })
  })

  it('only QUEUED and RUNNING keep polling', () => {
    expect(isImportRunning('QUEUED')).toBe(true)
    expect(isImportRunning('RUNNING')).toBe(true)
    expect(isImportRunning('PREVIEW')).toBe(false)
    expect(isImportRunning('DONE')).toBe(false)
  })

  it('invite toast in pt-BR singular and plural', () => {
    expect(invitesToast(0)).toBe('Nenhum contato sem convite')
    expect(invitesToast(1)).toBe('1 convite será enviado')
    expect(invitesToast(12)).toBe('12 convites serão enviados')
  })
})
