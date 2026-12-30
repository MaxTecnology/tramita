import { act, fireEvent, screen, userEvent, waitFor } from '@testing-library/react-native'
import { router } from 'expo-router'
import { renderRouter } from 'expo-router/testing-library'
import { Alert, AppState } from 'react-native'
import * as DocumentPicker from 'expo-document-picker'
import { getState, load, signOut } from '@/lib/session'
import { answerWith, files, sizes, vault, type Call } from '@/test/helpers'

jest.setTimeout(20_000)
jest.mock('expo-font', () => ({ ...jest.requireActual('expo-font'), useFonts: () => [true, null] }))

interface Asked { id: string; title: string; description: string | null; status: string; rejectionReason: string | null; boardId: string | null; cancelledByType: string | null; cancellationReason: string | null; createdAt: string; attachments: object[] }
const request = (over: Partial<Asked> = {}): Asked => ({
  id: 'q-1', title: 'Certidão atualizada', description: 'Para o banco.', status: 'PENDING', rejectionReason: null, boardId: null, cancelledByType: null, cancellationReason: null,
  createdAt: '2026-12-20T12:00:00.000Z', attachments: [], ...over,
})
const DEPARTMENTS = [{ id: 'd-1', name: 'Fiscal' }, { id: 'd-2', name: 'Pessoal' }]
const SERVICES = [
  { kind: 'OS', id: 's-1', name: 'Certidão negativa', description: 'Federal, estadual e municipal.', departmentId: 'd-1', requiresCompetence: true },
  { kind: 'PROCESS', id: 's-2', name: 'Abertura de filial', description: null, departmentId: 'd-2', requiresCompetence: false },
]
let requests: Asked[]
let departments: typeof DEPARTMENTS
const keys = new Set<string>()
type Answer = { status: number; body?: unknown }
const create = (c: Call) => {
  // As the API: the same key returns the one that exists
  const key = String(c.body?.idempotencyKey)
  if (keys.has(key)) return { status: 201, body: { id: 'new' } }
  keys.add(key)
  requests = [request({ id: 'new', title: String(c.body?.title), description: null, createdAt: '2026-12-28T12:00:00.000Z' }), ...requests]
  return { status: 201, body: { id: 'new' } }
}
const attach = (c: Call) => {
  const id = c.path.split('/')[3]
  requests = requests.map((r) => (r.id === id ? { ...r, attachments: [...r.attachments, { id: `f-${r.attachments.length}`, filename: String(c.body?.file), size: 1000, url: 'https://files.test/a', createdAt: new Date().toISOString() }] } : r))
  return { status: 201, body: {} }
}
const server = (over: (call: Call) => Answer | Promise<Answer> | undefined = () => undefined) => answerWith((call) => {
  const special = over(call)
  if (special) return special
  if (call.path === '/portal/clients') return { status: 200, body: [{ id: 'c-1', name: 'Padaria Central Ltda' }] }
  if (call.path.startsWith('/portal/home')) return { status: 200, body: { todo: [], newDocuments: [], documentsToSendInProcesses: 0 } }
  if (call.path === '/portal/office') return { status: 200, body: { name: 'Horizonte', logoUrl: null } }
  if (call.path.startsWith('/portal/conversations')) return { status: 200, body: { items: [{ kind: 'request', id: 'q-1', title: 'Certidão atualizada', departmentName: 'Fiscal', competence: null, process: null, unread: 0, link: '/portal/requests?request=q-1', lastMessage: null }], hasMore: false } }
  if (call.path === '/requests/q-1/comments') return { status: 200, body: [] }
  if (call.path.startsWith('/portal/departments')) return { status: 200, body: departments }
  if (call.path.startsWith('/portal/services')) return { status: 200, body: SERVICES }
  if (call.path === '/portal/requests' && call.method === 'POST') return create(call)
  if (call.path.endsWith('/cancel')) { requests = requests.map((r) => ({ ...r, status: 'CANCELLED', cancelledByType: 'CLIENT' })); return { status: 200, body: {} } }
  if (call.path.endsWith('/attachments')) return attach(call)
  if (call.path.startsWith('/portal/requests?')) return { status: 200, body: requests }
  if (call.path.startsWith('/auth/app/version')) return { status: 200, body: { supported: true, minimumVersion: null } }
  if (call.path === '/auth/app/refresh') return { status: 200, body: { accessToken: 'access-a', refreshToken: 'refresh-a' } }
  return { status: 204 }
})
async function openApp(initialUrl: string) {
  files.add('document/installed')
  vault.set('tramita.accounts', JSON.stringify({ accounts: [{ id: 'a', name: 'Ana Ribeiro', orgName: 'Horizonte' }], activeId: 'a' }))
  vault.set('tramita.token.a', 'refresh-a')
  await load()
  await renderRouter('./src/app', { initialUrl })
  return userEvent.setup({ advanceTimers: jest.advanceTimersByTime })
}
const chooses = (name: string) => jest.mocked(DocumentPicker.getDocumentAsync).mockImplementationOnce(async () => {
  files.add(`cache/DocumentPicker/${name}`)
  return { canceled: false, assets: [{ uri: `cache/DocumentPicker/${name}`, name, mimeType: 'application/pdf', size: 1000, lastModified: 0 }] }
})
const posts = (calls: Call[], end: string) => calls.filter((c) => c.method === 'POST' && c.path.endsWith(end))
const left = () => [...files].filter((f) => f.startsWith('cache/'))
type User = Awaited<ReturnType<typeof openApp>>
async function addFile(user: User, button: string | RegExp, name: string) {
  chooses(name)
  await user.press(await screen.findByRole('button', { name: button }))
  await user.press(screen.getByRole('button', { name: 'Escolher arquivo' }))
}
async function fill(user: User, title = 'Preciso de um relatório') {
  await user.press(await screen.findByRole('button', { name: 'Fiscal' }))
  await fireEvent.changeText(screen.getByLabelText('Título'), title)
}

beforeEach(() => {
  jest.useFakeTimers({ now: new Date(2026, 11, 28, 14, 32) })
  keys.clear()
  vault.clear()
  files.clear()
  sizes.clear()
  requests = [request()]
  departments = DEPARTMENTS
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: () => undefined } as ReturnType<typeof AppState.addEventListener>)
})
afterEach(async () => {
  answerWith(() => ({ status: 204 }))
  await act(async () => { for (const { id } of getState().accounts) await signOut(id) })
  jest.restoreAllMocks()
  jest.useRealTimers()
})

describe('solicitações', () => {
  it('from Mais: how many are open, and each one with its answer', async () => {
    requests = [
      request({ status: 'NEEDS_INFO' }),
      request({ id: 'q-2', title: 'Parcelamento do DAS', status: 'REJECTED', rejectionReason: 'Já existe um ativo.' }),
      request({ id: 'q-3', title: 'Mudança de endereço', status: 'APPROVED', boardId: 'b-1' }),
      request({ id: 'q-4', title: 'Alvará', status: 'CANCELLED', boardId: 'b-2', cancelledByType: 'USER', cancellationReason: 'Pedido repetido.' }),
    ]
    server()
    const user = await openApp('/more')
    await user.press(await screen.findByRole('button', { name: 'Solicitações, 1 aberta' }))
    expect(await screen.findByText('Aguardando sua resposta')).toBeOnTheScreen()
    expect(screen.getByRole('button', { name: 'Responder em Certidão atualizada' })).toBeOnTheScreen()
    expect(screen.getByText('Motivo: Já existe um ativo.')).toBeOnTheScreen()
    expect(screen.getByRole('button', { name: 'Ver o processo de Mudança de endereço' })).toBeOnTheScreen()
    expect(screen.getByText('Cancelada pelo escritório: Pedido repetido.')).toBeOnTheScreen()
    expect(screen.queryByRole('button', { name: 'Ver o processo de Alvará' })).toBeNull()
    // Only the open one still takes files and can be cancelled
    expect(screen.getAllByRole('button', { name: /^Anexar arquivo/ })).toHaveLength(1)
    expect(screen.getAllByRole('button', { name: /^Cancelar/ })).toHaveLength(1)
  })

  it('cancels only after asking', async () => {
    const calls = server()
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
    const user = await openApp('/requests')
    await user.press(await screen.findByRole('button', { name: 'Cancelar Certidão atualizada' }))
    expect(calls.some((c) => c.path.endsWith('/cancel'))).toBe(false)
    await act(async () => { alert.mock.calls[0]?.[2]?.find((b) => b.style === 'destructive')?.onPress?.() })
    expect(await screen.findByText('Cancelada')).toBeOnTheScreen()
  })

  it('attaches a file: seen before it goes, and it stays for another try without internet', async () => {
    let offline = true
    const calls = server((c) => { if (offline && c.path.endsWith('/attachments')) throw new Error('offline'); return undefined })
    const user = await openApp('/requests')
    await addFile(user, 'Anexar arquivo em Certidão atualizada', 'rg.pdf')
    expect(posts(calls, '/attachments')).toHaveLength(0)
    await user.press(await screen.findByRole('button', { name: 'Enviar para Horizonte' }))
    expect(await screen.findByText(/Sem resposta do Tramita/)).toBeOnTheScreen()
    offline = false
    await user.press(screen.getByRole('button', { name: 'Tentar de novo com rg.pdf' }))
    expect(await screen.findByRole('button', { name: 'Abrir rg.pdf' })).toBeOnTheScreen()
    expect(left()).toEqual([])
  })

  it('the attachment arrived but the answer was lost: not sent twice', async () => {
    const calls = server((c) => { if (c.path.endsWith('/attachments')) { attach(c); throw new Error('offline') } return undefined })
    const user = await openApp('/requests')
    await addFile(user, 'Anexar arquivo em Certidão atualizada', 'rg.pdf')
    await user.press(await screen.findByRole('button', { name: 'Enviar para Horizonte' }))
    expect(await screen.findByRole('button', { name: 'Abrir rg.pdf' })).toBeOnTheScreen()
    expect(screen.queryByText(/Sem resposta/)).toBeNull()
    expect(posts(calls, '/attachments')).toHaveLength(1)
  })

  it('the office answered before the file arrived: says which one did not go, until the person has seen it', async () => {
    server((c) => {
      if (!c.path.endsWith('/attachments')) return undefined
      requests = [request({ status: 'APPROVED' })]
      return { status: 422, body: { message: 'Só é possível enviar anexos enquanto a solicitação está em análise' } }
    })
    const user = await openApp('/requests')
    await addFile(user, 'Anexar arquivo em Certidão atualizada', 'rg.pdf')
    await user.press(await screen.findByRole('button', { name: 'Enviar para Horizonte' }))
    expect(await screen.findByText('Aprovada')).toBeOnTheScreen()
    expect(screen.getByText('rg.pdf não foi anexado.')).toBeOnTheScreen()
    expect(screen.getByText(/enquanto a solicitação está em análise/)).toBeOnTheScreen()
    await user.press(screen.getByRole('button', { name: 'Entendi, rg.pdf' }))
    expect(screen.queryByText('rg.pdf não foi anexado.')).toBeNull()
    expect(left()).toEqual([])
  })

  it('it failed, but the list shows that it arrived, in a request already closed: nothing to say', async () => {
    let offline = true
    server((c) => {
      if (offline && c.path.endsWith('/attachments')) { attach(c); requests = requests.map((r) => ({ ...r, status: 'APPROVED' })) }
      if (offline && (c.path.endsWith('/attachments') || c.path.startsWith('/portal/requests?')) && requests[0]?.status === 'APPROVED') throw new Error('offline')
      return undefined
    })
    const user = await openApp('/requests')
    await addFile(user, 'Anexar arquivo em Certidão atualizada', 'rg.pdf')
    await user.press(await screen.findByRole('button', { name: 'Enviar para Horizonte' }))
    await screen.findByRole('button', { name: 'Tentar de novo com rg.pdf' }, { timeout: 5000 })
    offline = false
    await act(async () => { screen.getByTestId('requests').props.refreshControl.props.onRefresh() })
    expect(await screen.findByRole('button', { name: 'Abrir rg.pdf' })).toBeOnTheScreen()
    await waitFor(() => expect(screen.queryByText('rg.pdf não foi anexado.')).toBeNull())
    expect(left()).toEqual([])
  })

  it('the one of a conversation comes first', async () => {
    requests = [request({ id: 'q-0', title: 'Outra' }), request()]
    server()
    const user = await openApp('/conversation/q-1?kind=request&clientId=c-1')
    await user.press(await screen.findByRole('button', { name: 'Ver solicitação' }))
    await screen.findByText('Para o banco.', { exact: true }).catch(() => undefined)
    const titles = (await screen.findAllByRole('header')).map((h) => h.props.children)
    expect(titles.indexOf('Certidão atualizada')).toBeLessThan(titles.indexOf('Outra'))
  })
})

describe('nova solicitação', () => {
  it('free: needs a title and a department, and goes with its files', async () => {
    const calls = server()
    const user = await openApp('/requests')
    await user.press(await screen.findByRole('button', { name: 'Nova solicitação' }))
    await user.press(await screen.findByRole('button', { name: 'Enviar solicitação' }))
    expect(screen.getByText('Escolha o departamento.')).toBeOnTheScreen()
    await fill(user)
    await fireEvent.changeText(screen.getByLabelText('Descrição'), 'De janeiro a junho')
    await addFile(user, 'Anexar arquivo', 'modelo.pdf')
    await addFile(user, 'Anexar arquivo', 'lista.pdf')
    expect(await screen.findByText('lista.pdf')).toBeOnTheScreen()
    await user.press(screen.getByRole('button', { name: 'Enviar solicitação' }))
    expect(await screen.findByRole('button', { name: 'Abrir lista.pdf' })).toBeOnTheScreen()
    expect(posts(calls, '/portal/requests').map((c) => c.body)).toEqual([{ clientId: 'c-1', title: 'Preciso de um relatório', description: 'De janeiro a junho', departmentId: 'd-1', idempotencyKey: expect.stringMatching(/^[A-Za-z0-9-]{16,64}$/) }])
    expect(posts(calls, '/requests/new/attachments').map((c) => c.body?.file)).toEqual(['modelo.pdf', 'lista.pdf'])
    expect(left()).toEqual([])
  })

  it('does not go while a file is still being prepared', async () => {
    const calls = server()
    const user = await openApp('/new-request')
    await fill(user)
    let ready: (answer: Awaited<ReturnType<typeof DocumentPicker.getDocumentAsync>>) => void = () => undefined
    jest.mocked(DocumentPicker.getDocumentAsync).mockImplementationOnce(() => new Promise((ok) => { ready = ok }))
    await user.press(screen.getByRole('button', { name: 'Anexar arquivo' }))
    await user.press(screen.getByRole('button', { name: 'Escolher arquivo' }))
    expect(screen.getByRole('button', { name: 'Enviar solicitação' })).toBeBusy()
    // It would come in anyway
    expect(screen.queryByRole('button', { name: 'Cancelar' })).toBeNull()
    await user.press(screen.getByRole('button', { name: 'Enviar solicitação' }))
    await act(async () => { ready({ canceled: true, assets: null }) })
    expect(posts(calls, '/portal/requests')).toEqual([])
    expect(screen.getByRole('button', { name: 'Enviar solicitação' })).not.toBeBusy()
  })

  it('a service brings its name, its department and asks for the month', async () => {
    const calls = server()
    const user = await openApp('/new-request')
    await user.press(await screen.findByRole('button', { name: /^Certidão negativa/ }))
    expect(screen.getByLabelText('Título')).toHaveProp('value', 'Certidão negativa')
    expect(screen.queryByRole('button', { name: 'Fiscal' })).toBeNull()
    await user.press(screen.getByRole('button', { name: 'Mês anterior' }))
    await user.press(screen.getByRole('button', { name: 'Enviar solicitação' }))
    await waitFor(() => expect(posts(calls, '/portal/requests')).toHaveLength(1))
    expect(posts(calls, '/portal/requests')[0]?.body).toEqual({ clientId: 'c-1', title: 'Certidão negativa', osModelId: 's-1', competence: '2026-11', idempotencyKey: expect.any(String) })
  })

  it('a process goes by its own id, without a month; a title already typed stays', async () => {
    const calls = server()
    const user = await openApp('/new-request')
    await fireEvent.changeText(await screen.findByLabelText('Título'), 'Filial em Maceió')
    await user.press(await screen.findByRole('button', { name: /^Abertura de filial/ }))
    await user.press(screen.getByRole('button', { name: 'Enviar solicitação' }))
    await waitFor(() => expect(posts(calls, '/portal/requests')[0]?.body).toEqual({ clientId: 'c-1', title: 'Filial em Maceió', processTemplateId: 's-2', idempotencyKey: expect.any(String) }))
  })

  it('a single department is already chosen', async () => {
    departments = [DEPARTMENTS[1]!]
    const calls = server()
    const user = await openApp('/new-request')
    await fireEvent.changeText(await screen.findByLabelText('Título'), 'Férias')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Pessoal' })).toBeSelected())
    await user.press(screen.getByRole('button', { name: 'Enviar solicitação' }))
    await waitFor(() => expect(posts(calls, '/portal/requests')[0]?.body).toMatchObject({ departmentId: 'd-2' }))
  })

  it('without internet nothing typed or chosen is lost, even after leaving the screen', async () => {
    let offline = true
    const calls = server((c) => { if (offline && c.method === 'POST' && c.path === '/portal/requests') throw new Error('offline'); return undefined })
    const user = await openApp('/requests')
    await user.press(await screen.findByRole('button', { name: 'Nova solicitação' }))
    await fill(user)
    await addFile(user, 'Anexar arquivo', 'modelo.pdf')
    await user.press(await screen.findByRole('button', { name: 'Enviar solicitação' }))
    expect(await screen.findByText(/Sem resposta do Tramita/)).toBeOnTheScreen()
    await act(async () => { router.back() })
    await user.press(await screen.findByRole('button', { name: 'Nova solicitação' }))
    expect(screen.getByLabelText('Título')).toHaveProp('value', 'Preciso de um relatório')
    expect(screen.getByText('modelo.pdf')).toBeOnTheScreen()
    offline = false
    await user.press(screen.getByRole('button', { name: 'Enviar solicitação' }))
    expect(await screen.findByRole('button', { name: 'Abrir modelo.pdf' })).toBeOnTheScreen()
    expect(requests.filter((r) => r.title === 'Preciso de um relatório')).toHaveLength(1)
    expect(posts(calls, '/portal/requests')).toHaveLength(2)
  })

  it('created, and the answer got lost: trying again goes with the same key', async () => {
    let lost = true
    const calls = server((c) => { if (lost && c.method === 'POST' && c.path === '/portal/requests') { create(c); throw new Error('offline') } return undefined })
    const user = await openApp('/new-request')
    await fill(user)
    await user.press(screen.getByRole('button', { name: 'Enviar solicitação' }))
    expect(await screen.findByText(/Sem resposta do Tramita/)).toBeOnTheScreen()
    lost = false
    await user.press(screen.getByRole('button', { name: 'Enviar solicitação' }))
    expect(await screen.findByRole('header', { name: 'Solicitações' })).toBeOnTheScreen()
    const [first, second] = posts(calls, '/portal/requests').map((c) => c.body?.idempotencyKey)
    expect(second).toBe(first)
    expect(requests.filter((r) => r.title === 'Preciso de um relatório')).toHaveLength(1)
  })

  it('failed, and a colleague asked for the same service meanwhile: the files do not go to theirs', async () => {
    let offline = true
    const calls = server((c) => { if (offline && c.method === 'POST' && c.path === '/portal/requests') throw new Error('offline'); return undefined })
    const user = await openApp('/new-request')
    await fill(user, 'Certidão negativa')
    await addFile(user, 'Anexar arquivo', 'modelo.pdf')
    await user.press(await screen.findByRole('button', { name: 'Enviar solicitação' }))
    await screen.findByText(/Sem resposta do Tramita/)
    requests = [request({ id: 'theirs', title: 'Certidão negativa' }), ...requests]
    offline = false
    await user.press(screen.getByRole('button', { name: 'Enviar solicitação' }))
    expect(await screen.findByRole('button', { name: 'Abrir modelo.pdf' })).toBeOnTheScreen()
    expect(requests.find((r) => r.id === 'theirs')?.attachments).toEqual([])
    expect(posts(calls, '/portal/requests/new/attachments')).toHaveLength(1)
  })

  it('refused for another reason: tries again with the same key, since the first try may be there', async () => {
    let refuse = true
    const calls = server((c) => (refuse && c.method === 'POST' && c.path === '/portal/requests' ? { status: 403, body: { message: 'Assinatura suspensa.' } } : undefined))
    const user = await openApp('/new-request')
    await fill(user)
    await user.press(screen.getByRole('button', { name: 'Enviar solicitação' }))
    expect(await screen.findByText('Assinatura suspensa.')).toBeOnTheScreen()
    refuse = false
    await user.press(screen.getByRole('button', { name: 'Enviar solicitação' }))
    await screen.findByRole('header', { name: 'Solicitações' })
    const [first, second] = posts(calls, '/portal/requests').map((c) => c.body?.idempotencyKey)
    expect(second).toBe(first)
  })

  describe('it had arrived before what was changed', () => {
    const arrived = (c: Call) => (c.method === 'POST' && c.path === '/portal/requests' ? { status: 409, body: { message: 'Este pedido já tinha chegado.' } } : undefined)
    async function refused(answer: (c: Call) => ReturnType<typeof arrived> = arrived) {
      const calls = server(answer)
      const user = await openApp('/new-request')
      await fill(user)
      await addFile(user, 'Anexar arquivo', 'modelo.pdf')
      await user.press(await screen.findByRole('button', { name: 'Enviar solicitação' }))
      expect(await screen.findByText('Este pedido já tinha chegado.')).toBeOnTheScreen()
      return { calls, user }
    }

    it('the button that sends is gone; changing the text brings it back, with the same key', async () => {
      const { calls, user } = await refused()
      expect(screen.queryByRole('button', { name: 'Enviar solicitação' })).toBeNull()
      await fireEvent.changeText(screen.getByLabelText('Descrição'), 'Mais um detalhe')
      await user.press(screen.getByRole('button', { name: 'Enviar solicitação' }))
      expect(await screen.findByText('Este pedido já tinha chegado.')).toBeOnTheScreen()
      const [first, second] = posts(calls, '/portal/requests').map((c) => c.body?.idempotencyKey)
      expect(second).toBe(first)
    })

    it('another one only when the person says so', async () => {
      let first = true
      const { calls, user } = await refused((c) => { if (first && c.method === 'POST' && c.path === '/portal/requests') { first = false; return arrived(c) } return undefined })
      await user.press(screen.getByRole('button', { name: 'Enviar como um pedido novo' }))
      expect(await screen.findByRole('button', { name: 'Abrir modelo.pdf' })).toBeOnTheScreen()
      const sent = posts(calls, '/portal/requests').map((c) => c.body?.idempotencyKey)
      expect(sent).toHaveLength(2)
      expect(sent[1]).not.toBe(sent[0])
    })

    it('the one that arrived is enough: the text and the files are discarded', async () => {
      const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
      const { calls, user } = await refused()
      expect(screen.getByText('Os arquivos escolhidos aqui não foram junto. Você pode anexá-los na solicitação que chegou.')).toBeOnTheScreen()
      await user.press(screen.getByRole('button', { name: 'Descartar e ver solicitações' }))
      // Nothing is lost before the person confirms
      expect(left()).toHaveLength(1)
      await act(async () => { alert.mock.calls[0]?.[2]?.find((b) => b.text === 'Descartar')?.onPress?.() })
      expect(await screen.findByRole('header', { name: 'Solicitações' })).toBeOnTheScreen()
      expect(left()).toEqual([])
      await user.press(screen.getByRole('button', { name: 'Nova solicitação' }))
      expect((await screen.findByLabelText('Título')).props.value).toBe('')
      expect(posts(calls, '/portal/requests')).toHaveLength(1)
    })
  })

  it('the files go one at a time', async () => {
    let arrive: () => void = () => undefined
    const calls = server((c) => (c.path.endsWith('/attachments') ? new Promise((ok) => { arrive = () => ok(attach(c)) }) : undefined))
    const user = await openApp('/new-request')
    await fill(user)
    await addFile(user, 'Anexar arquivo', 'um.pdf')
    await addFile(user, 'Anexar arquivo', 'dois.pdf')
    await user.press(await screen.findByRole('button', { name: 'Enviar solicitação' }))
    await waitFor(() => expect(posts(calls, '/attachments')).toHaveLength(1))
    // The second one waits its turn, and cannot be sent by hand meanwhile
    for (const b of await screen.findAllByRole('button', { name: 'Enviar para Horizonte' })) expect(b).toBeDisabled()
    await act(async () => { arrive() })
    await waitFor(() => expect(posts(calls, '/attachments').map((c) => c.body?.file)).toEqual(['um.pdf', 'dois.pdf']))
    await act(async () => { arrive() })
    expect(await screen.findByRole('button', { name: 'Abrir dois.pdf' })).toBeOnTheScreen()
  })

  it('one file fails: the request exists and the file waits in it for another try', async () => {
    let refuse = true
    server((c) => { if (refuse && c.path.endsWith('/attachments')) throw new Error('offline'); return undefined })
    const user = await openApp('/new-request')
    await fill(user)
    await addFile(user, 'Anexar arquivo', 'modelo.pdf')
    await user.press(await screen.findByRole('button', { name: 'Enviar solicitação' }))
    await screen.findByRole('header', { name: 'Solicitações' })
    refuse = false
    await user.press(await screen.findByRole('button', { name: 'Tentar de novo com modelo.pdf' }))
    expect(await screen.findByRole('button', { name: 'Abrir modelo.pdf' })).toBeOnTheScreen()
  })

  it('a file taken off, or an access that left the phone, leaves no copy', async () => {
    server()
    const user = await openApp('/new-request')
    await addFile(user, 'Anexar arquivo', 'modelo.pdf')
    await user.press(await screen.findByRole('button', { name: 'Tirar modelo.pdf' }))
    expect(left()).toEqual([])
    await addFile(user, 'Anexar arquivo', 'outro.pdf')
    await screen.findByText('outro.pdf')
    await act(async () => { await signOut('a') })
    expect(left()).toEqual([])
  })
})
