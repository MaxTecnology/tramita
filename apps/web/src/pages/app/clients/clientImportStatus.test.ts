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
    const all = (queued: number) => invitesToast({ queued, waiting: 0, dailyLimit: 500 })
    expect(all(0)).toEqual({ level: 'success', message: 'Nenhum contato sem convite' })
    expect(all(1)).toEqual({ level: 'success', message: '1 convite será enviado' })
    expect(all(12)).toEqual({ level: 'success', message: '12 convites serão enviados' })
  })

  it('invite toast reads the answer of an API not updated yet (deploy window: only queued)', () => {
    expect(invitesToast({ queued: 3 })).toEqual({ level: 'success', message: '3 convites serão enviados' })
  })

  it('invite toast warns when the daily limit leaves contacts for tomorrow', () => {
    expect(invitesToast({ queued: 500, waiting: 120, dailyLimit: 500 })).toEqual({
      level: 'warning', message: '500 convites serão enviados hoje. O limite é de 500 por dia: envie de novo amanhã para os outros 120.',
    })
    expect(invitesToast({ queued: 1, waiting: 1, dailyLimit: 500 })).toEqual({
      level: 'warning', message: '1 convite será enviado hoje. O limite é de 500 por dia: envie de novo amanhã para o contato que falta.',
    })
    expect(invitesToast({ queued: 0, waiting: 30, dailyLimit: 500 })).toEqual({
      level: 'warning', message: 'O limite de 500 convites por dia já foi atingido. Envie de novo amanhã para os 30 que faltam.',
    })
    expect(invitesToast({ queued: 0, waiting: 1, dailyLimit: 500 })).toEqual({
      level: 'warning', message: 'O limite de 500 convites por dia já foi atingido. Envie de novo amanhã para o contato que falta.',
    })
  })
})
