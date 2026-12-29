import { act, fireEvent, screen, userEvent, waitFor } from '@testing-library/react-native'
import { renderRouter } from 'expo-router/testing-library'
import { Alert, AppState, Linking } from 'react-native'
import { chooseCompany, getState, load, signOut } from '@/lib/session'
import { answerWith, files, vault, type Call } from '@/test/helpers'

jest.setTimeout(20_000)
jest.mock('expo-font', () => ({ ...jest.requireActual('expo-font'), useFonts: () => [true, null] }))

const COMPANY = { id: 'c-1', name: 'Padaria Central Ltda' }
const GUIDE = {
  id: 'g-1', number: '2026-0042', title: 'DAS de novembro', dueDate: '2020-12-21T00:00:00.000Z', status: 'SENT', attachmentId: 'a-1',
  createdAt: '2020-12-01T12:00:00.000Z', competence: '2020-11-01T00:00:00.000Z', requiresPayment: true, amount: '1284.60',
  paidAt: null as string | null, paidAmount: null as string | null, fileUpdatedAt: null, departmentName: 'Fiscal',
}
const PAPER = { ...GUIDE, id: 'd-2', title: 'Contrato social', dueDate: null, competence: null, requiresPayment: false, amount: null }
const DETAIL = {
  ...GUIDE, clientId: COMPANY.id, content: 'Pagar no banco.', attachment: { filename: 'das.pdf', mimeType: 'application/pdf' },
  paymentProof: null, paidBy: null as { name: string } | null, conversationTaskId: 't-1' as string | null,
  events: [{ type: 'SENT', actorName: 'Bruno Lima', actorType: 'user', detail: null, createdAt: '2020-12-01T12:00:00.000Z' }],
}
const PAID = { ...DETAIL, paidAt: '2020-12-20T12:00:00.000Z', paidAmount: '1300.00', paidBy: { name: 'Ana Ribeiro' } }
const todo = { kind: 'guide', id: GUIDE.id, title: GUIDE.title, taskTitle: 'Fiscal', dueDate: GUIDE.dueDate, amount: GUIDE.amount, rejectionReason: null }

type Answer = { status: number; body?: unknown }
const portal = (over: (call: Call) => Answer | undefined = () => undefined) => (call: Call): Answer => {
  const special = over(call)
  if (special) return special
  if (call.path === '/portal/clients') return { status: 200, body: [COMPANY] }
  if (call.path.startsWith('/portal/home')) return { status: 200, body: { todo: [todo], newDocuments: [{ id: PAPER.id, title: PAPER.title, createdAt: PAPER.createdAt }] } }
  if (call.path === '/portal/office') return { status: 200, body: { name: 'Horizonte', logoUrl: null } }
  if (call.path.startsWith('/portal/departments')) return { status: 200, body: [{ id: 'dep-1', name: 'Fiscal' }, { id: 'dep-2', name: 'Pessoal' }] }
  if (call.path.startsWith('/portal/protocols?')) return { status: 200, body: [GUIDE, PAPER] }
  if (call.path === '/portal/protocols/g-1') return { status: 200, body: DETAIL }
  if (call.path.startsWith('/auth/app/version')) return { status: 200, body: { supported: true, minimumVersion: null } }
  if (call.path === '/auth/app/refresh') return { status: 200, body: { accessToken: 'access-a', refreshToken: 'refresh-a' } }
  return { status: 204 }
}

async function openApp(initialUrl: string) {
  files.add('document/installed')
  vault.set('tramita.accounts', JSON.stringify({ accounts: [{ id: 'a', name: 'Ana Ribeiro', orgName: 'Horizonte' }], activeId: 'a' }))
  vault.set('tramita.token.a', 'refresh-a')
  await load()
  await renderRouter('./src/app', { initialUrl })
  return userEvent.setup({ advanceTimers: jest.advanceTimersByTime })
}
const answerAlert = (label: string) => jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => { buttons?.find((b) => b.text === label)?.onPress?.() })
const lists = (calls: Call[]) => calls.filter((c) => c.path.startsWith('/portal/protocols?')).map((c) => new URLSearchParams(c.path.split('?')[1]))

beforeEach(() => {
  jest.useFakeTimers()
  vault.clear()
  files.clear()
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: () => undefined } as ReturnType<typeof AppState.addEventListener>)
})
afterEach(async () => {
  answerWith(() => ({ status: 204 }))
  await act(async () => { for (const { id } of getState().accounts) await signOut(id) })
  jest.restoreAllMocks()
  jest.useRealTimers()
})

describe('documentos', () => {
  it('each one says its situation, and a guide says how much', async () => {
    answerWith(portal())
    await openApp('/documents')
    expect(await screen.findByRole('button', { name: 'DAS de novembro, Fiscal, competência 11/2020, venceu 21/12/2020, Vencida, não paga, R$\u00a01.284,60' })).toBeOnTheScreen()
    expect(screen.getByRole('button', { name: 'Contrato social, Fiscal, Não visto' })).toBeOnTheScreen()
  })

  it('situation, name, department and month narrow the list, asked to the server', async () => {
    const calls = answerWith(portal())
    const user = await openApp('/documents')
    await screen.findByText('DAS de novembro')
    await user.press(screen.getByRole('button', { name: 'A pagar' }))
    await user.paste(screen.getByLabelText('Buscar'), 'das')
    await user.press(screen.getByRole('button', { name: 'Filtros' }))
    await user.press(await screen.findByRole('button', { name: 'Fiscal' }))
    await user.press(screen.getByRole('button', { name: 'Escolher o mês' }))
    await user.press(screen.getByRole('button', { name: 'Mês anterior' }))
    await act(async () => { await jest.advanceTimersByTimeAsync(1000) })
    const now = new Date()
    const month = new Date(Date.UTC(now.getFullYear(), now.getMonth() - 1, 1)).toISOString().slice(0, 7)
    expect(Object.fromEntries(lists(calls).at(-1)!)).toEqual({ clientId: 'c-1', paymentStatus: 'unpaid', search: 'das', departmentId: 'dep-1', competence: month })
    expect(screen.getByRole('button', { name: 'Filtros, 2' })).toBeOnTheScreen()
  })

  it('typing asks once, not at every letter', async () => {
    const calls = answerWith(portal())
    const user = await openApp('/documents')
    await screen.findByText('DAS de novembro')
    const before = lists(calls).length
    for (const text of ['c', 'con', 'contrato']) await fireEvent.changeText(screen.getByLabelText('Buscar'), text)
    await act(async () => { await jest.advanceTimersByTimeAsync(1000) })
    expect(lists(calls).length - before).toBe(1)
    expect(lists(calls).at(-1)?.get('search')).toBe('contrato')
  })

  it('another company starts clean: neither the list nor the filters of the one before', async () => {
    const calls = answerWith((call) => {
      if (call.path === '/portal/clients') return { status: 200, body: [COMPANY, { id: 'c-2', name: 'Mercado Sol Ltda' }] }
      if (call.path.includes('/portal/protocols?') && call.path.includes('c-2')) return new Promise(() => {})
      return portal()(call)
    })
    const user = await openApp('/documents')
    await screen.findByText('DAS de novembro')
    await user.press(screen.getByRole('button', { name: 'A pagar' }))
    await act(async () => { await chooseCompany('a', 'c-2') })
    expect(await screen.findByText('Mercado Sol Ltda')).toBeOnTheScreen()
    expect(screen.queryByText('DAS de novembro')).toBeNull()
    expect(Object.fromEntries(lists(calls).at(-1)!)).toEqual({ clientId: 'c-2' })
  })

  it('a document opened is no longer "not seen" in the list', async () => {
    let seen = false
    answerWith(portal((c) => {
      if (c.path === '/portal/protocols/d-2') { seen = true; return { status: 200, body: { ...DETAIL, ...PAPER, status: 'VIEWED' } } }
      return c.path.startsWith('/portal/protocols?') && seen ? { status: 200, body: [{ ...PAPER, status: 'VIEWED' }] } : undefined
    }))
    const user = await openApp('/documents')
    await user.press(await screen.findByRole('button', { name: /^Contrato social.*Não visto$/ }))
    await user.press(await screen.findByRole('button', { name: 'Voltar' }))
    expect(await screen.findByRole('button', { name: 'Contrato social, Fiscal, Visto' })).toBeOnTheScreen()
  })

  it('a company the person lost: refreshing goes to the one they still have', async () => {
    let lost = false
    answerWith(portal((c) => {
      if (lost && c.path === '/portal/clients') return { status: 200, body: [{ id: 'c-2', name: 'Mercado Sol Ltda' }] }
      return lost && c.path.includes('clientId=c-1') ? { status: 404, body: { message: 'Empresa não encontrada' } } : undefined
    }))
    const user = await openApp('/documents')
    await screen.findByText('DAS de novembro')
    lost = true
    await user.press(screen.getByRole('button', { name: 'Pagos' }))
    await user.press(await screen.findByRole('button', { name: 'Tentar de novo' }))
    expect(await screen.findByText('DAS de novembro')).toBeOnTheScreen()
    expect(screen.queryByText('Empresa não encontrada')).toBeNull()
  })

  it('nothing with the filters is not the same as nothing sent', async () => {
    answerWith(portal((c) => (c.path.startsWith('/portal/protocols?') ? { status: 200, body: [] } : undefined)))
    const user = await openApp('/documents')
    expect(await screen.findByText('O que o escritório enviar aparece aqui.')).toBeOnTheScreen()
    await user.press(screen.getByRole('button', { name: 'Pagos' }))
    expect(await screen.findByText('Nada com esses filtros.')).toBeOnTheScreen()
  })

  it('a list that did not load says so, never "nothing"', async () => {
    let fails = true
    answerWith(portal((c) => (fails && c.path.startsWith('/portal/protocols?') ? { status: 403, body: { message: 'Sem acesso agora.' } } : undefined)))
    const user = await openApp('/documents')
    expect(await screen.findByText('Sem acesso agora.')).toBeOnTheScreen()
    expect(screen.queryByText('O que o escritório enviar aparece aqui.')).toBeNull()
    fails = false
    await user.press(screen.getByRole('button', { name: 'Tentar de novo' }))
    expect(await screen.findByText('DAS de novembro')).toBeOnTheScreen()
  })
})

describe('guia', () => {
  it('opens from the first screen, and a new document too', async () => {
    const calls = answerWith(portal())
    const user = await openApp('/')
    await user.press(await screen.findByRole('button', { name: /^DAS de novembro/ }))
    expect(await screen.findByText('Venceu em 21/12/2020')).toBeOnTheScreen()
    expect(screen.getByText('R$\u00a01.284,60')).toBeOnTheScreen()
    expect(screen.getByText('O valor pode ter mudado. Peça ao escritório uma guia atualizada antes de pagar.')).toBeOnTheScreen()
    expect(screen.getByText('Pagar no banco.')).toBeOnTheScreen()
    expect(screen.getByText('Enviado pelo escritório')).toBeOnTheScreen()
    expect(screen.getByLabelText('Vencimento, 21/12/2020')).toBeEnabled()
    await user.press(screen.getByRole('button', { name: 'Voltar' }))
    await user.press(await screen.findByRole('button', { name: /^Contrato social/ }))
    await waitFor(() => expect(calls.some((c) => c.path === '/portal/protocols/d-2')).toBe(true))
  })

  it('the file opens in the browser of the phone', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined)
    answerWith(portal((c) => (c.path.endsWith('/download') ? { status: 200, body: { url: 'https://files.test/das.pdf' } } : undefined)))
    const user = await openApp('/document/g-1')
    await user.press(await screen.findByRole('button', { name: 'Abrir o arquivo' }))
    await waitFor(() => expect(open).toHaveBeenCalledWith('https://files.test/das.pdf'))
  })

  it('marking as paid sends the amount typed, and shows it paid', async () => {
    let paid = false
    const calls = answerWith(portal((c) => {
      if (c.path === '/portal/protocols/g-1/pay') { paid = true; return { status: 200, body: {} } }
      return c.path === '/portal/protocols/g-1' && paid ? { status: 200, body: PAID } : undefined
    }))
    const user = await openApp('/document/g-1')
    const amount = await screen.findByLabelText('Valor pago')
    expect(amount).toHaveDisplayValue('1.284,60')
    await user.clear(amount)
    await user.paste(amount, '1.300,00')
    await user.press(screen.getByRole('button', { name: 'Marcar como paga' }))
    expect(await screen.findByText('Marcada por Ana Ribeiro.')).toBeOnTheScreen()
    expect(screen.getByText('R$\u00a01.300,00')).toBeOnTheScreen()
    expect(calls.filter((c) => c.path.endsWith('/pay')).map((c) => [c.method, c.body])).toEqual([['POST', { amount: '1300.00' }]])
    expect(screen.queryByLabelText('Valor pago')).toBeNull()
  })

  it('an amount that is not one goes nowhere', async () => {
    const calls = answerWith(portal())
    const user = await openApp('/document/g-1')
    const amount = await screen.findByLabelText('Valor pago')
    await user.clear(amount)
    await user.paste(amount, '12.8,4')
    await user.press(screen.getByRole('button', { name: 'Marcar como paga' }))
    expect(await screen.findByText('Valor inválido. Use o formato 1.234,56.')).toBeOnTheScreen()
    expect(calls.some((c) => c.path.endsWith('/pay'))).toBe(false)
  })

  it('the answer of the payment got lost: the screen shows what the server has', async () => {
    let paid = false
    answerWith(portal((c) => {
      if (c.path.endsWith('/pay')) { paid = true; throw new Error('offline') }
      return c.path === '/portal/protocols/g-1' && paid ? { status: 200, body: PAID } : undefined
    }))
    const user = await openApp('/document/g-1')
    await user.press(await screen.findByRole('button', { name: 'Marcar como paga' }))
    expect(await screen.findByText('Marcada por Ana Ribeiro.')).toBeOnTheScreen()
    expect(screen.queryByText(/Sem resposta do Tramita/)).toBeNull()
    // Undone afterwards: the old error does not come back with the form
    answerWith(portal())
    answerAlert('Desfazer')
    await user.press(screen.getByRole('button', { name: 'Desfazer pagamento' }))
    await screen.findByLabelText('Valor pago')
    expect(screen.queryByText(/Sem resposta do Tramita/)).toBeNull()
  })

  it('left before the answer of the payment: the first screen still learns of it', async () => {
    let answer = (_: Answer): void => undefined
    let paid = false
    answerWith((call) => {
      if (call.path.endsWith('/pay')) return new Promise<Answer>((ok) => { answer = ok })
      return portal((c) => (paid && c.path.startsWith('/portal/home') ? { status: 200, body: { todo: [], newDocuments: [] } } : undefined))(call)
    })
    const user = await openApp('/')
    await user.press(await screen.findByRole('button', { name: /^DAS de novembro/ }))
    await user.press(await screen.findByRole('button', { name: 'Marcar como paga' }))
    await user.press(screen.getByRole('button', { name: 'Voltar' }))
    paid = true
    await act(async () => { answer({ status: 200, body: {} }) })
    expect(await screen.findByText('Tudo em dia')).toBeOnTheScreen()
  })

  it('a refusal of the office is said', async () => {
    answerWith(portal((c) => (c.path.endsWith('/pay') ? { status: 403, body: { message: 'Escritório suspenso.' } } : undefined)))
    const user = await openApp('/document/g-1')
    await user.press(await screen.findByRole('button', { name: 'Marcar como paga' }))
    expect(await screen.findByText('Escritório suspenso.')).toBeOnTheScreen()
  })

  it('undoing asks first', async () => {
    let paid = true
    const calls = answerWith(portal((c) => {
      if (c.method === 'DELETE') { paid = false; return { status: 200, body: {} } }
      return c.path === '/portal/protocols/g-1' && paid ? { status: 200, body: PAID } : undefined
    }))
    const alert = answerAlert('Cancelar')
    const user = await openApp('/document/g-1')
    await user.press(await screen.findByRole('button', { name: 'Desfazer pagamento' }))
    expect(alert).toHaveBeenCalled()
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false)
    answerAlert('Desfazer')
    await user.press(screen.getByRole('button', { name: 'Desfazer pagamento' }))
    expect(await screen.findByLabelText('Valor pago')).toBeOnTheScreen()
  })

  it('cancelled by the office while open: the old amount is no longer shown', async () => {
    let cancelled = false
    answerWith(portal((c) => {
      if (c.path.endsWith('/pay')) { cancelled = true; return { status: 409, body: { message: 'Esse documento foi cancelado pelo escritório' } } }
      return cancelled && c.path === '/portal/protocols/g-1' ? { status: 404, body: { message: 'Protocolo não encontrado' } } : undefined
    }))
    const user = await openApp('/document/g-1')
    await user.press(await screen.findByRole('button', { name: 'Marcar como paga' }))
    expect(await screen.findByText('Este documento não está mais disponível.')).toBeOnTheScreen()
    expect(screen.queryByText('R$\u00a01.284,60')).toBeNull()
  })

  it('cancelled: opening the file finds out, and it leaves the first screen too', async () => {
    let cancelled = false
    answerWith(portal((c) => {
      if (c.path.startsWith('/portal/protocols/g-1') && (cancelled || c.path.endsWith('/download'))) { cancelled = true; return { status: 404, body: { message: 'Protocolo não encontrado' } } }
      return cancelled && c.path.startsWith('/portal/home') ? { status: 200, body: { todo: [], newDocuments: [] } } : undefined
    }))
    const user = await openApp('/')
    await user.press(await screen.findByRole('button', { name: /^DAS de novembro/ }))
    await user.press(await screen.findByRole('button', { name: 'Abrir o arquivo' }))
    expect(await screen.findByText('Este documento não está mais disponível.')).toBeOnTheScreen()
    await user.press(screen.getByRole('button', { name: 'Voltar' }))
    expect(await screen.findByText('Tudo em dia')).toBeOnTheScreen()
  })

  it('a document that is not a guide has nothing to pay', async () => {
    answerWith(portal((c) => (c.path === '/portal/protocols/g-1' ? { status: 200, body: { ...DETAIL, ...PAPER, id: 'g-1', status: 'VIEWED' } } : undefined)))
    await openApp('/document/g-1')
    expect(await screen.findByText('Contrato social')).toBeOnTheScreen()
    expect(screen.getByText('Visto')).toBeOnTheScreen()
    expect(screen.queryByLabelText('Valor pago')).toBeNull()
  })
})
