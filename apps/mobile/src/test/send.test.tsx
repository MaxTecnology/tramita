import { act, fireEvent, screen, userEvent, waitFor } from '@testing-library/react-native'
import { router } from 'expo-router'
import { renderRouter } from 'expo-router/testing-library'
import { Alert, AppState, Linking } from 'react-native'
import * as DocumentPicker from 'expo-document-picker'
import { ImageManipulator } from 'expo-image-manipulator'
import * as ImagePicker from 'expo-image-picker'
import { chooseCompany, getState, load, signOut } from '@/lib/session'
import { answerWith, files, sizes, vault, type Call } from '@/test/helpers'

jest.setTimeout(20_000)
jest.mock('expo-local-authentication', () => ({ authenticateAsync: jest.fn(async () => ({ success: true })) }))
jest.mock('expo-font', () => ({ ...jest.requireActual('expo-font'), useFonts: () => [true, null] }))

const COMPANY = { id: 'c-1', name: 'Padaria Central Ltda' }
const BASE = { taskId: 't-1', taskTitle: 'Fechamento fiscal', departmentName: 'Fiscal', rejectionReason: null as string | null, fileName: null as string | null, fileUrl: null as string | null, fileSize: null as number | null, uploadedAt: null as string | null, clientCanChange: false }
const ASKED = { ...BASE, id: 'r-1', name: 'Extrato bancário', status: 'PENDING' }
const SENT = { ...ASKED, status: 'UPLOADED', fileName: 'extrato.pdf', fileUrl: 'https://files.test/extrato', fileSize: 1000, uploadedAt: '2026-12-20T12:00:00.000Z', clientCanChange: true }
const APPROVAL = {
  id: 'ap-1', taskId: 't-1', title: 'Balancete', message: 'Confira os valores.', status: 'PENDING', requestedAt: '2026-12-20T12:00:00.000Z', requestedByName: 'Bruno Lima',
  decidedAt: null as string | null, decisionNote: null as string | null, closeReason: null, waitedDays: null, decidedByName: null as string | null, decidedByClient: false, taskClosed: false, fileName: 'balancete.pdf', fileUrl: 'https://files.test/balancete',
}
const GUIDE = {
  id: 'g-1', number: '2026-0042', title: 'DAS de novembro', dueDate: '2020-12-21T00:00:00.000Z', status: 'SENT', competence: null, requiresPayment: true, amount: '1284.60', paidAt: null as string | null,
  paidAmount: null, fileUpdatedAt: null, departmentName: 'Fiscal', clientId: COMPANY.id, content: null, attachment: null, paymentProof: null, paidBy: null, conversationTaskId: null, events: [],
}

let asked: (typeof ASKED)[]
let approvals: (typeof APPROVAL)[]
let closed: boolean
let months: { competence: string; pending: number; total: number }[]
let todo: object[]
type Answer = { status: number; body?: unknown }

function server(over: (call: Call) => Answer | Promise<Answer> | undefined = () => undefined): Call[] {
  return answerWith((call) => {
    const special = over(call)
    if (special) return special
    if (call.path === '/portal/clients') return { status: 200, body: [COMPANY] }
    if (call.path.startsWith('/portal/home')) return { status: 200, body: { todo, newDocuments: [] } }
    if (call.path === '/portal/office') return { status: 200, body: { name: 'Horizonte', logoUrl: null } }
    if (call.path.startsWith('/portal/conversations')) return { status: 200, body: { items: [], hasMore: false } }
    if (call.path.startsWith('/portal/document-requests/months')) return { status: 200, body: months }
    if (call.path.startsWith('/portal/document-requests?')) {
      const tasks = asked.length + approvals.length > 0 ? [{ taskId: 't-1', title: 'Fechamento fiscal', departmentName: 'Fiscal', closed, requests: asked, approvals, unreadMessages: 0 }] : []
      return { status: 200, body: { competence: '2026-12', tasks } }
    }
    if (call.path.endsWith('/upload')) { asked = [{ ...SENT, fileName: String(call.body?.file), uploadedAt: new Date().toISOString() }]; return { status: 201, body: {} } }
    if (call.path.endsWith('/file') && call.method === 'DELETE') { asked = [ASKED]; return { status: 200, body: {} } }
    if (call.path.endsWith('/not-applicable')) { asked = [{ ...ASKED, status: call.method === 'POST' ? 'NOT_APPLICABLE' : 'PENDING' }]; return { status: 200, body: {} } }
    if (call.path === '/portal/protocols/g-1') return { status: 200, body: GUIDE }
    if (call.path.startsWith('/auth/app/version')) return { status: 200, body: { supported: true, minimumVersion: null } }
    if (call.path === '/auth/app/refresh') return { status: 200, body: { accessToken: 'access-a', refreshToken: 'refresh-a' } }
    return { status: 204 }
  })
}
const uploads = (calls: Call[]) => calls.filter((c) => c.path.endsWith('/upload'))

async function openApp(initialUrl = '/send', others: { id: string; name: string; orgName: string }[] = []) {
  files.add('document/installed')
  vault.set('tramita.accounts', JSON.stringify({ accounts: [{ id: 'a', name: 'Ana Ribeiro', orgName: 'Horizonte' }, ...others], activeId: 'a' }))
  vault.set('tramita.token.a', 'refresh-a')
  await load()
  await renderRouter('./src/app', { initialUrl })
  return userEvent.setup({ advanceTimers: jest.advanceTimersByTime })
}
const answerAlert = (label: string) => jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => { buttons?.find((b) => b.text === label)?.onPress?.() })
const chooses = (name: string, mimeType = 'application/pdf', size = 1000) => {
  jest.mocked(DocumentPicker.getDocumentAsync).mockImplementationOnce(async () => {
    const uri = `cache/DocumentPicker/${name}`
    files.add(uri)
    sizes.set(uri, size)
    return { canceled: false, assets: [{ uri, name, mimeType, size, lastModified: 0 }] }
  })
}
const photographs = () => {
  const shot = async () => {
    files.add('cache/ImagePicker/x.heic')
    return { canceled: false as const, assets: [{ uri: 'cache/ImagePicker/x.heic', width: 4000, height: 3000 }] }
  }
  jest.mocked(ImagePicker.launchCameraAsync).mockImplementationOnce(shot)
}
type User = Awaited<ReturnType<typeof openApp>>
const confirm = async (user: User, name = 'Enviar para Horizonte') => user.press(await screen.findByRole('button', { name }))
// Up to the button that sends
async function choose(user: User) {
  await user.press(await screen.findByRole('button', { name: 'Enviar arquivo de Extrato bancário' }))
  await user.press(screen.getByRole('button', { name: 'Escolher arquivo' }))
  await screen.findByRole('button', { name: 'Enviar para Horizonte' })
}
const left = () => [...files].filter((f) => f.startsWith('cache/'))

beforeEach(() => {
  jest.useFakeTimers({ now: new Date(2026, 11, 28, 14, 32) })
  vault.clear()
  files.clear()
  sizes.clear()
  asked = [ASKED]
  approvals = []
  closed = false
  months = [{ competence: '2026-12', pending: 1, total: 1 }, { competence: '2026-11', pending: 0, total: 2 }]
  todo = []
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: () => undefined } as ReturnType<typeof AppState.addEventListener>)
})
afterEach(async () => {
  answerWith(() => ({ status: 204 }))
  await act(async () => { for (const { id } of getState().accounts) await signOut(id) })
  jest.restoreAllMocks()
  jest.useRealTimers()
})

describe('enviar', () => {
  it('opens in the current month and sends a file, leaving no copy on the phone', async () => {
    const calls = server()
    const user = await openApp()
    expect(await screen.findByRole('button', { name: '12/2026, 1 pendente' })).toBeSelected()
    chooses('extrato.pdf')
    await user.press(await screen.findByRole('button', { name: 'Enviar arquivo de Extrato bancário' }))
    await user.press(screen.getByRole('button', { name: 'Escolher arquivo' }))
    await confirm(user)
    expect(await screen.findByText('Enviado, em conferência')).toBeOnTheScreen()
    expect(uploads(calls)).toEqual([expect.objectContaining({ path: '/portal/tasks/t-1/documents/requests/r-1/upload', token: 'access-a', body: { file: 'extrato.pdf' } })])
    expect(left()).toEqual([])
  })

  it('a photo goes as JPEG, with a name that says what it is', async () => {
    const calls = server()
    const user = await openApp()
    photographs()
    await user.press(await screen.findByRole('button', { name: 'Enviar arquivo de Extrato bancário' }))
    await user.press(screen.getByRole('button', { name: 'Tirar foto' }))
    await confirm(user)
    await screen.findByText('Enviado, em conferência')
    expect(ImageManipulator.manipulate).toHaveBeenCalledWith('cache/ImagePicker/x.heic', expect.anything())
    expect(uploads(calls)[0]?.body).toEqual({ file: 'Foto 28-12-2026 14h32.jpg' })
    expect(left()).toEqual([])
  })

  it('a HEIC chosen among the files is converted too', async () => {
    const calls = server()
    const user = await openApp()
    chooses('recibo.HEIC', 'image/heic')
    await user.press(await screen.findByRole('button', { name: 'Enviar arquivo de Extrato bancário' }))
    await user.press(screen.getByRole('button', { name: 'Escolher arquivo' }))
    await confirm(user)
    await screen.findByText('Enviado, em conferência')
    expect(uploads(calls)[0]?.body).toEqual({ file: 'recibo.jpg' })
  })

  it('a blocked camera leads to the settings of the phone', async () => {
    server()
    jest.mocked(ImagePicker.requestCameraPermissionsAsync).mockResolvedValueOnce({ granted: false, canAskAgain: false } as Awaited<ReturnType<typeof ImagePicker.requestCameraPermissionsAsync>>)
    const settings = jest.spyOn(Linking, 'openSettings').mockResolvedValue()
    answerAlert('Abrir ajustes')
    const user = await openApp()
    await user.press(await screen.findByRole('button', { name: 'Enviar arquivo de Extrato bancário' }))
    await user.press(screen.getByRole('button', { name: 'Tirar foto' }))
    await waitFor(() => expect(settings).toHaveBeenCalled())
    expect(ImagePicker.launchCameraAsync).not.toHaveBeenCalled()
  })

  it('too big: says so without sending', async () => {
    const calls = server()
    const user = await openApp()
    chooses('video.zip', 'application/zip', 21 * 1024 * 1024)
    await user.press(await screen.findByRole('button', { name: 'Enviar arquivo de Extrato bancário' }))
    await user.press(screen.getByRole('button', { name: 'Escolher arquivo' }))
    expect(await screen.findByText('O arquivo passa do limite de 20 MB.')).toBeOnTheScreen()
    expect(uploads(calls)).toEqual([])
    expect(left()).toEqual([])
  })

  it('without internet the same file can be sent again, without choosing it again', async () => {
    let offline = true
    const calls = server((c) => { if (offline && c.path.endsWith('/upload')) throw new Error('offline'); return undefined })
    const user = await openApp()
    chooses('extrato.pdf')
    await user.press(await screen.findByRole('button', { name: 'Enviar arquivo de Extrato bancário' }))
    await user.press(screen.getByRole('button', { name: 'Escolher arquivo' }))
    await confirm(user)
    expect(await screen.findByText(/Sem resposta do Tramita/)).toBeOnTheScreen()
    offline = false
    await user.press(screen.getByRole('button', { name: 'Tentar de novo com extrato.pdf' }))
    expect(await screen.findByText('Enviado, em conferência')).toBeOnTheScreen()
    expect(uploads(calls)).toHaveLength(2)
    expect(left()).toEqual([])
  })

  it('the answer was lost but the file arrived: counts as sent', async () => {
    const calls = server((c) => {
      if (!c.path.endsWith('/upload')) return undefined
      asked = [{ ...SENT, uploadedAt: '2026-12-28T17:32:00.000Z' }]
      throw new Error('offline')
    })
    const user = await openApp()
    chooses('extrato.pdf')
    await user.press(await screen.findByRole('button', { name: 'Enviar arquivo de Extrato bancário' }))
    await user.press(screen.getByRole('button', { name: 'Escolher arquivo' }))
    await confirm(user)
    expect(await screen.findByText('Enviado, em conferência')).toBeOnTheScreen()
    expect(screen.queryByText(/Sem resposta/)).toBeNull()
    expect(uploads(calls)).toHaveLength(1)
  })

  it('nothing leaves the phone before the person sees what goes and to whom', async () => {
    const calls = server()
    const user = await openApp()
    chooses('extrato.pdf')
    await choose(user)
    expect(screen.getByText('extrato.pdf')).toBeOnTheScreen()
    expect(uploads(calls)).toEqual([])
    await user.press(screen.getByRole('button', { name: 'Desistir de extrato.pdf' }))
    expect(await screen.findByRole('button', { name: 'Enviar arquivo de Extrato bancário' })).toBeOnTheScreen()
    expect(left()).toEqual([])
  })

  it('it arrived, but neither the answer nor the check did: trying again checks before sending', async () => {
    let offline = false
    const calls = server((c) => {
      if (c.path.endsWith('/upload')) { asked = [{ ...SENT, uploadedAt: '2026-12-28T17:32:00.000Z' }]; offline = true }
      if (offline) throw new Error('offline')
      return undefined
    })
    const user = await openApp()
    chooses('extrato.pdf')
    await choose(user)
    await confirm(user)
    const again = await screen.findByRole('button', { name: 'Tentar de novo com extrato.pdf' })
    // Still without internet: does not send blindly
    await user.press(again)
    expect(await screen.findByRole('button', { name: 'Tentar de novo com extrato.pdf' })).toBeOnTheScreen()
    offline = false
    await user.press(screen.getByRole('button', { name: 'Tentar de novo com extrato.pdf' }))
    expect(await screen.findByText('Enviado, em conferência')).toBeOnTheScreen()
    expect(uploads(calls)).toHaveLength(1)
    expect(screen.queryByRole('button', { name: /^Tentar de novo/ })).toBeNull()
    expect(left()).toEqual([])
  })

  it('the list already shows it arrived: there is nothing to try again', async () => {
    let offline = false
    const calls = server((c) => {
      if (c.path.endsWith('/upload')) offline = true
      if (offline) throw new Error('offline')
      return undefined
    })
    const user = await openApp()
    chooses('extrato.pdf')
    await choose(user)
    await confirm(user)
    await screen.findByRole('button', { name: 'Tentar de novo com extrato.pdf' })
    offline = false
    asked = [{ ...SENT, uploadedAt: '2026-12-28T17:32:00.000Z' }]
    await act(async () => { screen.getByTestId('send').props.refreshControl.props.onRefresh() })
    expect(await screen.findByText('Enviado, em conferência')).toBeOnTheScreen()
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Tentar de novo/ })).toBeNull())
    expect(uploads(calls)).toHaveLength(1)
    expect(left()).toEqual([])
  })

  it('what someone else sent meanwhile does not pass for this one', async () => {
    server((c) => {
      if (!c.path.endsWith('/upload')) return undefined
      asked = [{ ...SENT, fileName: 'outro.pdf', uploadedAt: '2026-12-28T17:32:00.000Z' }]
      return { status: 502, body: '<html>' }
    })
    const user = await openApp()
    chooses('extrato.pdf')
    await choose(user)
    await confirm(user)
    expect(await screen.findByRole('button', { name: 'Tentar de novo com extrato.pdf' })).toBeOnTheScreen()
  })

  it('the same name but another size is not this one', async () => {
    server((c) => {
      if (!c.path.endsWith('/upload')) return undefined
      asked = [{ ...SENT, fileSize: 999, uploadedAt: '2026-12-28T17:32:00.000Z' }]
      return { status: 502, body: '<html>' }
    })
    const user = await openApp()
    chooses('extrato.pdf')
    await choose(user)
    await confirm(user)
    expect(await screen.findByRole('button', { name: 'Tentar de novo com extrato.pdf' })).toBeOnTheScreen()
  })

  it('it arrived and the office already refused it: trying again does not send the refused file once more', async () => {
    let offline = false
    const calls = server((c) => {
      if (c.path.endsWith('/upload')) offline = true
      if (offline) throw new Error('offline')
      return undefined
    })
    const user = await openApp()
    chooses('extrato.pdf')
    await choose(user)
    await confirm(user)
    const again = await screen.findByRole('button', { name: 'Tentar de novo com extrato.pdf' })
    offline = false
    asked = [{ ...SENT, status: 'REJECTED', rejectionReason: 'Falta a página 2', uploadedAt: '2026-12-28T17:32:00.000Z', clientCanChange: false }]
    await user.press(again)
    expect(await screen.findByText('Falta a página 2')).toBeOnTheScreen()
    expect(screen.getByRole('button', { name: 'Enviar outro arquivo de Extrato bancário' })).toBeOnTheScreen()
    expect(uploads(calls)).toHaveLength(1)
    expect(left()).toEqual([])
  })

  it('accepted, and the internet dropped before the list came: it does not ask for the file again', async () => {
    let offline = false
    server((c) => {
      if (offline) throw new Error('offline')
      if (c.path.endsWith('/upload')) { offline = true; return { status: 201, body: {} } }
      return undefined
    })
    const user = await openApp()
    chooses('extrato.pdf')
    await choose(user)
    await confirm(user)
    expect(await screen.findByText('Enviado, em conferência')).toBeOnTheScreen()
    await act(async () => { await jest.advanceTimersByTimeAsync(30_000) })
    expect(screen.getByText('Enviado, em conferência')).toBeOnTheScreen()
    expect(screen.queryByRole('button', { name: 'Enviar arquivo de Extrato bancário' })).toBeNull()
    // The list rules again as soon as it comes
    offline = false
    asked = [{ ...SENT, status: 'APPROVED', uploadedAt: '2026-12-28T17:32:00.000Z', clientCanChange: false }]
    await act(async () => { screen.getByTestId('send').props.refreshControl.props.onRefresh() })
    expect(await screen.findByText('Aprovado')).toBeOnTheScreen()
  })

  it('failed while the person was in another tab: tells which office, without the name of the file', async () => {
    let fail: (e: Error) => void = () => undefined
    server((c) => (c.path.endsWith('/upload') ? new Promise((_ok, no) => { fail = no }) : undefined))
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
    const user = await openApp()
    chooses('extrato.pdf')
    await choose(user)
    await confirm(user)
    await act(async () => { router.navigate('/') })
    await act(async () => { fail(new Error('offline')) })
    await waitFor(() => expect(alert).toHaveBeenCalledWith('Envio não confirmado', expect.stringContaining('Horizonte')))
    expect(JSON.stringify(alert.mock.calls)).not.toContain('extrato')
  })

  it('the office closed the task after the file was chosen: nothing left to send', async () => {
    server()
    const user = await openApp()
    chooses('extrato.pdf')
    await choose(user)
    closed = true
    await act(async () => { screen.getByTestId('send').props.refreshControl.props.onRefresh() })
    expect(await screen.findByText('Não precisa mais enviar')).toBeOnTheScreen()
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Enviar para Horizonte' })).toBeNull())
    expect(left()).toEqual([])
  })

  it('failed, and then the office closed the task: the old error goes away with the file', async () => {
    server((c) => { if (c.path.endsWith('/upload')) throw new Error('offline'); return undefined })
    const user = await openApp()
    chooses('extrato.pdf')
    await choose(user)
    await confirm(user)
    await screen.findByText(/Sem resposta do Tramita/)
    closed = true
    await act(async () => { screen.getByTestId('send').props.refreshControl.props.onRefresh() })
    expect(await screen.findByText('Não precisa mais enviar')).toBeOnTheScreen()
    await waitFor(() => expect(screen.queryByText(/Sem resposta do Tramita/)).toBeNull())
  })

  it('the phone erased the file meanwhile: asks for it again instead of blaming the internet', async () => {
    const calls = server()
    const user = await openApp()
    chooses('extrato.pdf')
    await choose(user)
    for (const f of left()) files.delete(f)
    await confirm(user)
    expect(await screen.findByText(/não está mais no celular/)).toBeOnTheScreen()
    expect(screen.queryByRole('button', { name: /^Tentar de novo/ })).toBeNull()
    expect(screen.getByRole('button', { name: 'Enviar arquivo de Extrato bancário' })).toBeOnTheScreen()
    expect(uploads(calls)).toEqual([])
  })

  it('signed out with a file on its way: no copy stays, and nothing comes back later', async () => {
    let fail: (e: Error) => void = () => undefined
    server((c) => (c.path.endsWith('/upload') ? new Promise((_ok, no) => { fail = no }) : undefined))
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
    const user = await openApp()
    chooses('extrato.pdf')
    await choose(user)
    await confirm(user)
    await act(async () => { await signOut('a') })
    await act(async () => { fail(new Error('offline')) })
    expect(left()).toEqual([])
    expect(alert).not.toHaveBeenCalled()
  })

  it('the screen closed under the picker: the file does not stay', async () => {
    server((c) => (c.path.includes('competence=2026-11') ? { status: 200, body: { tasks: [] } } : undefined))
    let give: () => void = () => undefined
    jest.mocked(DocumentPicker.getDocumentAsync).mockImplementationOnce(() => new Promise((ok) => {
      give = () => {
        files.add('cache/DocumentPicker/extrato.pdf')
        ok({ canceled: false, assets: [{ uri: 'cache/DocumentPicker/extrato.pdf', name: 'extrato.pdf', mimeType: 'application/pdf', size: 1000, lastModified: 0 }] })
      }
    }))
    const user = await openApp()
    await user.press(await screen.findByRole('button', { name: 'Enviar arquivo de Extrato bancário' }))
    await user.press(screen.getByRole('button', { name: 'Escolher arquivo' }))
    await user.press(screen.getByRole('button', { name: '11/2026, em dia' }))
    await screen.findByText('Nada pedido pelo escritório neste mês.')
    await act(async () => { give() })
    expect(left()).toEqual([])
  })

  it('failed while the person was in another month: tells, and it is still there', async () => {
    let fail: (e: Error) => void = () => undefined
    server((c) => (c.path.endsWith('/upload') ? new Promise((_ok, no) => { fail = no }) : c.path.includes('competence=2026-11') ? { status: 200, body: { tasks: [] } } : undefined))
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
    const user = await openApp()
    chooses('extrato.pdf')
    await choose(user)
    await confirm(user)
    await user.press(screen.getByRole('button', { name: '11/2026, em dia' }))
    await screen.findByText('Nada pedido pelo escritório neste mês.')
    await act(async () => { fail(new Error('offline')) })
    await waitFor(() => expect(alert).toHaveBeenCalledWith('Envio não confirmado', expect.stringContaining('Horizonte')))
    await user.press(screen.getByRole('button', { name: '12/2026, 1 pendente' }))
    expect(await screen.findByRole('button', { name: 'Tentar de novo com extrato.pdf' })).toBeOnTheScreen()
  })

  it('the session is renewed halfway and the file goes all the same', async () => {
    let expired = true
    const calls = server((c) => {
      if (!expired || !c.path.endsWith('/upload')) return undefined
      expired = false
      return { status: 401, body: { message: 'expired' } }
    })
    const user = await openApp()
    chooses('extrato.pdf')
    await choose(user)
    await confirm(user)
    expect(await screen.findByText('Enviado, em conferência')).toBeOnTheScreen()
    expect(uploads(calls)).toHaveLength(2)
  })

  it('no answer at all: gives up after three minutes', async () => {
    server((c) => (c.path.endsWith('/upload') ? new Promise(() => {}) : undefined))
    const user = await openApp()
    chooses('extrato.pdf')
    await choose(user)
    await confirm(user)
    await act(async () => { await jest.advanceTimersByTimeAsync(170_000) })
    expect(screen.queryByText(/Sem resposta/)).toBeNull()
    await act(async () => { await jest.advanceTimersByTimeAsync(20_000) })
    expect(await screen.findByText(/Sem resposta/)).toBeOnTheScreen()
  })

  it('too many requests: the file is kept', async () => {
    server((c) => (c.path.endsWith('/upload') ? { status: 429, body: { message: 'Muitas tentativas.' } } : undefined))
    const user = await openApp()
    chooses('extrato.pdf')
    await choose(user)
    await confirm(user)
    expect(await screen.findByRole('button', { name: 'Tentar de novo com extrato.pdf' })).toBeOnTheScreen()
  })

  it('who signs out leaves no file behind', async () => {
    server()
    const user = await openApp()
    chooses('extrato.pdf')
    await choose(user)
    files.add('cache/ImagePicker/esquecida.jpg')
    await act(async () => { await signOut('a') })
    await waitFor(() => expect(left()).toEqual([]))
  })

  it('a photo chosen among the files loses where it was taken', async () => {
    server()
    const user = await openApp()
    chooses('rg.jpg', 'image/jpeg')
    await choose(user)
    expect(ImageManipulator.manipulate).toHaveBeenCalledWith('cache/DocumentPicker/rg.jpg', { maxWidth: 2400 })
    expect(screen.getByText('rg.jpg')).toBeOnTheScreen()
  })

  it('so does a WEBP, which goes as JPEG', async () => {
    server()
    const user = await openApp()
    chooses('rg.webp', 'image/webp')
    await choose(user)
    expect(ImageManipulator.manipulate).toHaveBeenCalledWith('cache/DocumentPicker/rg.webp', { maxWidth: 2400 })
    expect(screen.getByText('rg.jpg')).toBeOnTheScreen()
  })

  it('a converted photo that already said JPG gets one ending only', async () => {
    server()
    const user = await openApp()
    chooses('foto.jpg', 'image/webp')
    await choose(user)
    expect(screen.getByText('foto.jpg')).toBeOnTheScreen()
  })

  it('a type the office does not receive is refused before sending', async () => {
    const calls = server()
    const user = await openApp()
    chooses('programa.exe', 'application/octet-stream')
    await user.press(await screen.findByRole('button', { name: 'Enviar arquivo de Extrato bancário' }))
    await user.press(screen.getByRole('button', { name: 'Escolher arquivo' }))
    expect(await screen.findByText(/Tipo de arquivo não permitido/)).toBeOnTheScreen()
    expect(uploads(calls)).toEqual([])
    expect(left()).toEqual([])
  })

  it('a strange name does not reach the request', async () => {
    const calls = server()
    const user = await openApp()
    chooses(`a"b\r\n\u202e${'x'.repeat(200)}.pdf`)
    await choose(user)
    await confirm(user)
    await screen.findByText('Enviado, em conferência')
    const name = String(uploads(calls)[0]?.body?.file)
    expect(name).toMatch(/^a_b_+x+\.pdf$/)
    expect(name.length).toBeLessThanOrEqual(120)
  })

  it('with more than one office, the screen says which one receives', async () => {
    server()
    await openApp('/send', [{ id: 'b', name: 'Ana Ribeiro', orgName: 'Meridiano' }])
    expect(await screen.findByText('Para Horizonte')).toBeOnTheScreen()
  })

  it('refused by the server: says why, and the way out is another file', async () => {
    server((c) => (c.path.endsWith('/upload') ? { status: 422, body: { message: 'O conteúdo do arquivo não confere.' } } : undefined))
    const user = await openApp()
    chooses('renomeado.pdf')
    await user.press(await screen.findByRole('button', { name: 'Enviar arquivo de Extrato bancário' }))
    await user.press(screen.getByRole('button', { name: 'Escolher arquivo' }))
    await confirm(user)
    expect(await screen.findByText('O conteúdo do arquivo não confere.')).toBeOnTheScreen()
    expect(screen.queryByRole('button', { name: /^Tentar de novo/ })).toBeNull()
    expect(left()).toEqual([])
  })

  it('what was sent can be opened and removed, after asking', async () => {
    asked = [SENT]
    const calls = server()
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue()
    const alert = answerAlert('Remover')
    const user = await openApp()
    await user.press(await screen.findByRole('button', { name: 'Abrir extrato.pdf' }))
    expect(open).toHaveBeenCalledWith('https://files.test/extrato')
    await user.press(screen.getByRole('button', { name: 'Remover o arquivo de Extrato bancário' }))
    expect(alert).toHaveBeenCalled()
    expect(await screen.findByText('Pendente')).toBeOnTheScreen()
    expect(calls.some((c) => c.method === 'DELETE' && c.path === '/portal/tasks/t-1/documents/requests/r-1/file')).toBe(true)
  })

  it('under review it can no longer be changed', async () => {
    asked = [{ ...SENT, clientCanChange: false }]
    server()
    await openApp()
    expect(await screen.findByText(/já está conferindo/)).toBeOnTheScreen()
    expect(screen.queryByRole('button', { name: /^Remover|^Trocar/ })).toBeNull()
  })

  it('refused by the office: shows the reason', async () => {
    asked = [{ ...SENT, status: 'REJECTED', rejectionReason: 'Falta a página 2', clientCanChange: false }]
    server()
    await openApp()
    expect(await screen.findByText('Falta a página 2')).toBeOnTheScreen()
    expect(screen.getByRole('button', { name: 'Enviar outro arquivo de Extrato bancário' })).toBeOnTheScreen()
  })

  it('nothing to send, and back', async () => {
    server()
    const user = await openApp()
    await user.press(await screen.findByRole('button', { name: 'Nada a enviar em Extrato bancário' }))
    await user.press(await screen.findByRole('button', { name: 'Desfazer nada a enviar em Extrato bancário' }))
    expect(await screen.findByText('Pendente')).toBeOnTheScreen()
  })

  it('a task the office closed asks for nothing more', async () => {
    closed = true
    server()
    await openApp()
    expect(await screen.findByText('Não precisa mais enviar')).toBeOnTheScreen()
    expect(screen.queryByRole('button', { name: /^Enviar arquivo/ })).toBeNull()
  })

  it('another month', async () => {
    const calls = server()
    const user = await openApp()
    await user.press(await screen.findByRole('button', { name: '11/2026, em dia' }))
    await waitFor(() => expect(calls.some((c) => c.path.includes('competence=2026-11'))).toBe(true))
  })

  it('nothing asked yet', async () => {
    months = []
    server()
    await openApp()
    expect(await screen.findByText('Quando o escritório precisar de algo, aparece aqui.')).toBeOnTheScreen()
  })

  it('the list did not come: says so and tries again', async () => {
    let broken = true
    server((c) => (broken && c.path.startsWith('/portal/document-requests?') ? { status: 403, body: { message: 'Sem acesso agora.' } } : undefined))
    const user = await openApp()
    expect(await screen.findByText('Sem acesso agora.')).toBeOnTheScreen()
    broken = false
    await user.press(screen.getByRole('button', { name: 'Tentar de novo' }))
    expect(await screen.findByText('Extrato bancário')).toBeOnTheScreen()
  })

  it('an item of the home opens its month', async () => {
    todo = [{ kind: 'document', id: 'r-9', title: 'Folha de ponto', taskTitle: 'Folha', dueDate: null, amount: null, rejectionReason: null, link: '/portal/send?competence=2026-11&task=t-1' }]
    const calls = server()
    const user = await openApp('/')
    await user.press(await screen.findByRole('button', { name: /^Folha de ponto/ }))
    await waitFor(() => expect(calls.some((c) => c.path.includes('competence=2026-11'))).toBe(true))
    expect(await screen.findByRole('button', { name: '11/2026, em dia' })).toBeSelected()
  })

  it('the month of an item is not carried to another company', async () => {
    server((c) => (c.path === '/portal/clients' ? { status: 200, body: [COMPANY, { id: 'c-2', name: 'Mercado Sol Ltda' }] } : undefined))
    await openApp('/send?competence=2026-11&task=t-1')
    expect(await screen.findByRole('button', { name: '11/2026, em dia' })).toBeSelected()
    await act(async () => { await chooseCompany('a', 'c-2') })
    await waitFor(() => expect(screen.getByRole('button', { name: '12/2026, 1 pendente' })).toBeSelected())
  })
})

describe('aprovações', () => {
  beforeEach(() => { asked = []; approvals = [APPROVAL] })

  it('approves after asking', async () => {
    const calls = server((c) => {
      if (c.path !== '/portal/approvals/ap-1/approve') return undefined
      approvals = [{ ...APPROVAL, status: 'APPROVED', decidedAt: '2026-12-28T17:00:00.000Z', decidedByName: 'Ana Ribeiro' }]
      return { status: 200, body: {} }
    })
    answerAlert('Aprovar')
    const user = await openApp()
    await user.press(await screen.findByRole('button', { name: 'Aprovar Balancete' }))
    expect(await screen.findByText('Aprovado por Ana Ribeiro em 28/12/2026')).toBeOnTheScreen()
    expect(calls.filter((c) => c.path.endsWith('/approve'))).toHaveLength(1)
  })

  it('asks for a change, saying what', async () => {
    const calls = server((c) => {
      if (c.path !== '/portal/approvals/ap-1/request-changes') return undefined
      approvals = [{ ...APPROVAL, status: 'CHANGES_REQUESTED', decidedAt: '2026-12-28T17:00:00.000Z', decidedByName: 'Ana Ribeiro', decisionNote: 'Falta o aluguel' }]
      return { status: 200, body: {} }
    })
    const user = await openApp()
    await user.press(await screen.findByRole('button', { name: 'Pedir ajuste em Balancete' }))
    await user.press(screen.getByRole('button', { name: 'Enviar pedido de ajuste' }))
    expect(screen.getByText('Diga o que precisa ser ajustado.')).toBeOnTheScreen()
    await fireEvent.changeText(screen.getByLabelText('O que precisa ser ajustado'), 'Falta o aluguel')
    await user.press(screen.getByRole('button', { name: 'Enviar pedido de ajuste' }))
    expect(await screen.findByText('Ajuste pedido por Ana Ribeiro em 28/12/2026')).toBeOnTheScreen()
    expect(calls.find((c) => c.path.endsWith('/request-changes'))?.body).toEqual({ note: 'Falta o aluguel' })
  })

  it('a closed task no longer waits for an answer', async () => {
    approvals = [{ ...APPROVAL, taskClosed: true }]
    server()
    await openApp()
    expect(await screen.findByText(/não é mais preciso responder/)).toBeOnTheScreen()
    expect(screen.queryByRole('button', { name: /^Aprovar/ })).toBeNull()
  })
})

describe('comprovante', () => {
  it('goes together with the amount', async () => {
    const calls = server((c) => (c.path === '/portal/protocols/g-1/pay' ? { status: 200, body: {} } : undefined))
    const user = await openApp('/document/g-1')
    chooses('comprovante.pdf')
    await user.press(await screen.findByRole('button', { name: 'Anexar comprovante' }))
    await user.press(screen.getByRole('button', { name: 'Escolher arquivo' }))
    expect(await screen.findByText('comprovante.pdf')).toBeOnTheScreen()
    await user.press(screen.getByRole('button', { name: 'Marcar como paga' }))
    await waitFor(() => expect(calls.find((c) => c.path.endsWith('/pay'))?.body).toEqual({ amount: '1284.60', file: 'comprovante.pdf' }))
    await waitFor(() => expect(left()).toEqual([]))
  })

  // Leaving is also what a tap on a notice of another office does
  const withProof = async () => {
    const user = await openApp('/document/g-1')
    chooses('comprovante.pdf')
    const amount = await screen.findByLabelText('Valor pago')
    await user.clear(amount)
    await user.paste(amount, '1.300,00')
    await user.press(screen.getByRole('button', { name: 'Anexar comprovante' }))
    await user.press(screen.getByRole('button', { name: 'Escolher arquivo' }))
    await screen.findByText('comprovante.pdf')
    return user
  }
  const comeBack = () => act(async () => { router.push('/document/g-1') })

  it('left halfway: the amount and the proof are still there, and leave the phone once paid', async () => {
    const calls = server((c) => (c.path === '/portal/protocols/g-1/pay' ? { status: 200, body: {} } : undefined))
    const user = await withProof()
    await user.press(screen.getByRole('button', { name: 'Voltar' }))
    expect(calls.some((c) => c.path.endsWith('/pay'))).toBe(false)
    await comeBack()
    expect(await screen.findByDisplayValue('1.300,00')).toBeOnTheScreen()
    expect(screen.getByText('comprovante.pdf')).toBeOnTheScreen()
    await user.press(screen.getByRole('button', { name: 'Marcar como paga' }))
    await waitFor(() => expect(calls.find((c) => c.path.endsWith('/pay'))?.body).toEqual({ amount: '1300.00', file: 'comprovante.pdf' }))
    await waitFor(() => expect(left()).toEqual([]))
  })

  it('left before the answer, and it failed: coming back says so, with everything ready to try again', async () => {
    let fail: (e: Error) => void = () => undefined
    server((c) => (c.path === '/portal/protocols/g-1/pay' ? new Promise((_ok, no) => { fail = no }) : undefined))
    const user = await withProof()
    await user.press(screen.getByRole('button', { name: 'Marcar como paga' }))
    await user.press(screen.getByRole('button', { name: 'Voltar' }))
    // Still on its way: not a second time
    await comeBack()
    expect(await screen.findByRole('button', { name: 'Marcar como paga' })).toBeBusy()
    expect(screen.queryByRole('button', { name: 'Tirar o comprovante' })).toBeNull()
    await user.press(screen.getByRole('button', { name: 'Voltar' }))
    await act(async () => { fail(new Error('offline')) })
    await comeBack()
    expect(await screen.findByText(/Sem resposta do Tramita/)).toBeOnTheScreen()
    expect(screen.getByDisplayValue('1.300,00')).toBeOnTheScreen()
    expect(screen.getByText('comprovante.pdf')).toBeOnTheScreen()
  })

  it('someone else marked it as paid: the proof does not stay on the phone', async () => {
    let paid = false
    server((c) => (c.path === '/portal/protocols/g-1' && paid ? { status: 200, body: { ...GUIDE, paidAt: '2026-12-20T12:00:00.000Z' } } : undefined))
    await withProof()
    paid = true
    await act(async () => { screen.getByTestId('document').props.refreshControl.props.onRefresh() })
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Marcar como paga' })).toBeNull())
    await waitFor(() => expect(left()).toEqual([]))
  })

  it('the office corrected the amount meanwhile: the proof stays', async () => {
    let amount = '1284.60'
    server((c) => (c.path === '/portal/protocols/g-1' ? { status: 200, body: { ...GUIDE, amount } } : undefined))
    const user = await openApp('/document/g-1')
    chooses('comprovante.pdf')
    await user.press(await screen.findByRole('button', { name: 'Anexar comprovante' }))
    await user.press(screen.getByRole('button', { name: 'Escolher arquivo' }))
    await screen.findByText('comprovante.pdf')
    amount = '1300.00'
    await act(async () => { screen.getByTestId('document').props.refreshControl.props.onRefresh() })
    expect(await screen.findByDisplayValue('1.300,00')).toBeOnTheScreen()
    expect(screen.getByText('comprovante.pdf')).toBeOnTheScreen()
  })

  // A big photo takes seconds on a slow phone: paid meanwhile, it would be left behind without a word
  it('still being prepared: nobody pays without it', async () => {
    const calls = server((c) => (c.path === '/portal/protocols/g-1/pay' ? { status: 200, body: {} } : undefined))
    const user = await openApp('/document/g-1')
    let ready: (answer: Awaited<ReturnType<typeof DocumentPicker.getDocumentAsync>>) => void = () => undefined
    jest.mocked(DocumentPicker.getDocumentAsync).mockImplementationOnce(() => new Promise((ok) => { ready = ok }))
    await user.press(await screen.findByRole('button', { name: 'Anexar comprovante' }))
    await user.press(screen.getByRole('button', { name: 'Escolher arquivo' }))
    expect(screen.getByRole('button', { name: 'Marcar como paga' })).toBeBusy()
    await user.press(screen.getByRole('button', { name: 'Marcar como paga' }))
    // Gave up choosing: pays without it, as before
    await act(async () => { ready({ canceled: true, assets: null }) })
    expect(calls.some((c) => c.path.endsWith('/pay'))).toBe(false)
    expect(screen.getByRole('button', { name: 'Marcar como paga' })).not.toBeBusy()
  })

  it('can be taken off before paying', async () => {
    const calls = server((c) => (c.path === '/portal/protocols/g-1/pay' ? { status: 200, body: {} } : undefined))
    const user = await openApp('/document/g-1')
    chooses('errado.pdf')
    await user.press(await screen.findByRole('button', { name: 'Anexar comprovante' }))
    await user.press(screen.getByRole('button', { name: 'Escolher arquivo' }))
    await user.press(await screen.findByRole('button', { name: 'Tirar o comprovante' }))
    await user.press(screen.getByRole('button', { name: 'Marcar como paga' }))
    await waitFor(() => expect(calls.find((c) => c.path.endsWith('/pay'))?.body).toEqual({ amount: '1284.60' }))
    expect(left()).toEqual([])
  })
})
