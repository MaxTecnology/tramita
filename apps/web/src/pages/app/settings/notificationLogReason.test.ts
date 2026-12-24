import { describe, expect, it } from 'vitest'
import { notificationLogReason } from './notificationLogReason'

describe('notificationLogReason', () => {
  it.each([
    ['FAILED', 'Sem confirmação do provedor: a mensagem pode ter sido entregue (timeout of 15000ms exceeded)', 'Sem confirmação do provedor: a mensagem pode ter sido entregue'],
    ['FAILED', 'Não enviado: o aviso passou de 24 horas na fila', 'Não enviado: o aviso passou de 24 horas na fila'],
    ['FAILED', 'Request failed with status code 400', null],
    ['PENDING', 'connect ECONNREFUSED', 'Falha passageira: vamos tentar de novo'],
    ['PENDING', null, null],
    ['SENT', null, null],
  ])('%s, %s', (status, error, expected) => { expect(notificationLogReason({ status, error })).toBe(expected) })
})
