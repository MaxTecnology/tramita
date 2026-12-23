import { describe, expect, it } from 'vitest'
import { dayLabel, endLabel, momentLabel, runAnswerText } from './inviteRunText'

const now = new Date('2027-01-05T23:30:00-03:00') // Tuesday night in Brasília, already the 6th in UTC

describe('inviteRunText', () => {
  it('says the day as people do, by the Brasília calendar', () => {
    expect(momentLabel('2027-01-05T23:45:00-03:00', now)).toBe('hoje às 23h45')
    expect(momentLabel('2027-01-06T09:00:00-03:00', now)).toBe('amanhã às 9h')
    expect(momentLabel('2027-01-07T09:00:00-03:00', now)).toBe('qui, 07/01 às 9h')
    expect(dayLabel('2027-01-07T16:12:00-03:00', now)).toBe('qui, 07/01')
  })

  it('says the end without repeating the day it starts', () => {
    const end = '2027-01-07T16:12:00-03:00'
    expect(endLabel(end, now)).toBe('termina por volta de qui, 07/01')
    expect(endLabel(end, now, '2027-01-07T09:00:00-03:00')).toBe('termina no mesmo dia')
    expect(endLabel('2027-01-06T10:00:00-03:00', now)).toBe('termina amanhã')
    expect(endLabel('2027-01-05T23:50:00-03:00', now)).toBe('termina hoje')
  })

  it('says what the click did', () => {
    const run = { status: 'RUNNING' } as never
    expect(runAnswerText({ created: true, added: 1200, run })).toBe('1.200 convites serão enviados')
    expect(runAnswerText({ created: true, added: 1, run })).toBe('1 convite será enviado')
    expect(runAnswerText({ created: false, added: 1, run })).toBe('1 contato entrou no envio em andamento')
    expect(runAnswerText({ created: false, added: 3, run: { status: 'PAUSED' } as never })).toBe('3 contatos entraram no envio, que está pausado')
    expect(runAnswerText({ created: false, added: 0, run: null })).toBe('Nenhum contato novo para convidar')
  })
})
