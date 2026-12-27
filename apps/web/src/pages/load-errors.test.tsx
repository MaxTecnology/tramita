import type { ReactElement } from 'react'
import { beforeEach, describe, expect, it } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { server } from '@/test/server'
import PortalLayout, { usePortalClient } from './portal/Layout'
import PortalHome from './portal/Home'
import PortalBoards from './portal/Boards'
import PortalBoard from './portal/Board'
import PortalRequests from './portal/Requests'
import PortalConversations from './portal/Conversations'
import ReceivedDocuments from './portal/ReceivedDocuments'
import ReceivedDocumentDetail from './portal/ReceivedDocumentDetail'
import SendDocuments from './portal/SendDocuments'
import Board from './app/Board'
import Clients from './app/Clients'
import DashboardMetrics from './app/DashboardMetrics'
import OSList from './app/OSList'
import Processes from './app/Processes'
import Requests from './app/Requests'
import Tasks from './app/Tasks'
import UnpaidGuides from './app/UnpaidGuides'
import UserTransfer from './app/UserTransfer'
import Users from './app/Users'
import ReviewQueue from './app/document-reader/ReviewQueue'
import ClientImport from './app/clients/ClientImport'
import ClientUserForm from './app/settings/ClientUserForm'
import ClientUsers from './app/settings/ClientUsers'
import DelayReasons from './app/settings/DelayReasons'
import Departments from './app/settings/Departments'
import DocumentModelForm from './app/settings/DocumentModelForm'
import DocumentModels from './app/settings/DocumentModels'
import Holidays from './app/settings/Holidays'
import Notifications from './app/settings/Notifications'
import Profile from './app/settings/Profile'
import OSModelForm from './app/settings/OSModelForm'
import OSModels from './app/settings/OSModels'
import ProcessTemplateForm from './app/settings/ProcessTemplateForm'
import ProcessTemplates from './app/settings/ProcessTemplates'
import RecurringGenerationConsole from './app/settings/RecurringGenerationConsole'
import RecurringTemplateForm from './app/settings/RecurringTemplateForm'
import RecurringTemplateManage from './app/settings/RecurringTemplateManage'
import RecurringTemplates from './app/settings/RecurringTemplates'
import TemplateImport from './app/settings/TemplateImport'
import MasterDashboard from './master/Dashboard'
import OrganizationDetail from './master/OrganizationDetail'
import Organizations from './master/Organizations'
import Plans from './master/Plans'
import Subscription from './org/Subscription'

const API = 'http://localhost:3000'
// What an empty screen says. None of it may show when the truth is "it did not load".
const EMPTY = /^(Nenhum(?! arquivo escolhido)|Nenhuma|Sem |Ainda não há|Nada )|não tem mais clientes/

function renderAt(role: string, element: ReactElement, path: string, url = path) {
  localStorage.setItem('user', JSON.stringify({ id: 'u1', name: 'Ana', role, organizationId: 'o1', orgName: 'Escritório' }))
  localStorage.setItem('accessToken', 'x')
  const page = role === 'CLIENT' ? <Route element={<PortalLayout />}><Route path={path} element={element} /></Route> : <Route path={path} element={element} />
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[url]}><Routes>{page}</Routes></MemoryRouter>
    </QueryClientProvider>,
  )
}

const failAll = (status = 500) => http.all(`${API}/*`, () => HttpResponse.json({ message: 'Erro' }, { status }))
const companies = http.get(`${API}/portal/clients`, () => HttpResponse.json([{ id: 'c1', name: 'ACME' }]))

beforeEach(() => localStorage.clear())

type Case = [what: string, element: ReactElement, path: string, url?: string]
const portal: Case[] = [
  ['o resumo', <PortalHome />, '/portal/home'],
  ['os processos', <PortalBoards />, '/portal/board'],
  ['o processo', <PortalBoard />, '/portal/board/:boardId', '/portal/board/b1'],
  ['as solicitações', <PortalRequests />, '/portal/requests'],
  ['as conversas', <PortalConversations />, '/portal/conversations'],
  ['os documentos', <ReceivedDocuments />, '/portal/documents'],
  ['o documento', <ReceivedDocumentDetail />, '/portal/documents/:id', '/portal/documents/d1'],
  ['os meses', <SendDocuments />, '/portal/send'],
]
const office: Case[] = [
  ['o processo', <Board />, '/app/board/:boardId', '/app/board/b1'],
  ['os clientes', <Clients />, '/app/clients'],
  ['as métricas', <DashboardMetrics />, '/app/dashboard'],
  ['as ordens de serviço', <OSList />, '/app/os'],
  ['os processos', <Processes />, '/app/processes'],
  ['as solicitações', <Requests />, '/app/requests'],
  ['as tarefas', <Tasks />, '/app/tasks'],
  ['as guias', <UnpaidGuides />, '/app/guides'],
  ['as responsabilidades', <UserTransfer />, '/app/users/:id/transfer', '/app/users/u2/transfer'],
  ['os usuários', <Users />, '/app/users'],
  ['a fila de documentos', <ReviewQueue />, '/app/document-reader'],
  ['as importações', <ClientImport />, '/app/clients/import'],
  ['o acesso', <ClientUserForm />, '/s/:id', '/s/1'],
  ['os acessos', <ClientUsers />, '/s'],
  ['os motivos de atraso', <DelayReasons />, '/s'],
  ['os departamentos', <Departments />, '/s'],
  ['o modelo', <DocumentModelForm />, '/s/:id', '/s/1'],
  ['os modelos', <DocumentModels />, '/s'],
  ['os feriados', <Holidays />, '/s'],
  ['as configurações', <Notifications />, '/s'],
  ['o modelo de OS', <OSModelForm />, '/s/:id', '/s/1'],
  ['os modelos de OS', <OSModels />, '/s'],
  ['o modelo de processo', <ProcessTemplateForm />, '/s/:id', '/s/1'],
  ['os modelos de processo', <ProcessTemplates />, '/s'],
  ['as tarefas recorrentes', <RecurringGenerationConsole />, '/s'],
  ['a tarefa recorrente', <RecurringTemplateForm />, '/s/:id', '/s/1'],
  ['a tarefa recorrente', <RecurringTemplateManage />, '/s/:id', '/s/1'],
  ['as tarefas recorrentes', <RecurringTemplates />, '/s'],
  ['as importações', <TemplateImport />, '/s'],
  ['a assinatura', <Subscription />, '/org/subscription'],
]
const master: Case[] = [
  ['o escritório', <OrganizationDetail />, '/master/:id', '/master/1'],
  ['os escritórios', <Organizations />, '/master'],
  ['os planos', <Plans />, '/master/plans'],
  ['a receita', <MasterDashboard />, '/master/dashboard'],
]

describe.each([['CLIENT', portal], ['ORG_ADMIN', office], ['MASTER', master]] as const)('with the API failing, %s', (role, cases) => {
  it.each(cases as Case[])('is told that it did not load: %s', async (what, element, path, url) => {
    server.use(failAll())
    if (role === 'CLIENT') server.use(companies)
    renderAt(role, element, path, url)
    expect(await screen.findByText(`Não foi possível carregar ${what}.`)).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Tentar de novo' }).length).toBeGreaterThan(0)
    await waitFor(() => expect(screen.queryByText(/^Carregando/)).toBeNull())
    expect(screen.queryAllByText(EMPTY).map((e) => e.textContent)).toEqual([])
  })
})

// Also what trying again shows until the answer comes
describe.each([['CLIENT', portal], ['ORG_ADMIN', office], ['MASTER', master]] as const)('while the API has not answered, %s', (role, cases) => {
  it.each(cases as Case[])('is not told that it is empty: %s', async (_what, element, path, url) => {
    server.use(http.all(`${API}/*`, async () => { await delay('infinite'); return new HttpResponse() }))
    if (role === 'CLIENT') server.use(companies)
    renderAt(role, element, path, url)
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.queryAllByText(EMPTY).map((e) => e.textContent)).toEqual([])
  })
})

describe('lists inside a page that did open', () => {
  const template = {
    id: 't1', title: 'ICMS', departmentId: 'dp', department: { id: 'dp', name: 'Fiscal' }, periodicity: 'MONTHLY', priority: 'MEDIUM',
    dueDayOfPeriod: 20, dueBusinessDayRoll: 'NONE', dueMonthAnchor: 1, competenceMonthOffset: 1, targetOffsetDays: 0, targetBusinessDayRoll: 'NONE',
    extraLeadMonths: 0, autoCompleteOnAllActivitiesDone: false, notifyViaWhatsapp: false, notifyViaEmail: false, visibleToClient: true,
    isActive: true, documentRequests: [], documentDeliveries: [], dueScope: 'FEDERAL', onlyListedLocations: false, dueRules: [],
  }
  const waiting = http.all(`${API}/*`, async () => { await delay('infinite'); return new HttpResponse() })

  it.each([['waiting', waiting], ['failed', failAll()]])('the recurring task page, with its lists %s, does not say they are empty', async (_state, others) => {
    server.use(others)
    server.use(http.get(`${API}/recurring-templates/t1`, () => HttpResponse.json(template)))
    renderAt('ORG_ADMIN', <RecurringTemplateManage />, '/t/:id', '/t/t1')
    await screen.findByText('Vincular clientes')
    await new Promise((r) => setTimeout(r, 100))
    expect(screen.queryAllByText(EMPTY).map((e) => e.textContent)).toEqual([])
  })

  it.each([['waiting', waiting], ['failed', failAll()]])('the user form, with the departments %s, does not ask for one to be registered', async (_state, others) => {
    server.use(others)
    renderAt('ORG_ADMIN', <Users />, '/app/users')
    await userEvent.click(await screen.findByRole('button', { name: 'Novo usuário' }))
    await screen.findByRole('heading', { name: 'Departamentos' })
    await new Promise((r) => setTimeout(r, 100))
    expect(screen.queryByText(/Cadastre um departamento/)).toBeNull()
  })

  it('the user form lets the departments be tried again without closing it', async () => {
    server.use(failAll())
    renderAt('ORG_ADMIN', <Users />, '/app/users')
    await userEvent.click(await screen.findByRole('button', { name: 'Novo usuário' }))
    const form = await screen.findByRole('dialog')
    expect(await within(form).findByText('Não foi possível carregar os departamentos.')).toBeInTheDocument()
    server.use(http.get(`${API}/departments`, () => HttpResponse.json([{ id: 'dp', name: 'Fiscal' }])))
    await userEvent.click(within(form).getByRole('button', { name: 'Tentar de novo' }))
    expect(await within(form).findByText('Fiscal')).toBeInTheDocument()
  })

  it.each([['waiting', waiting], ['failed', failAll()]])('the recurring task form, with the office rule %s, states no day and no date as if they were the office\'s', async (_state, others) => {
    server.use(others)
    renderAt('ORG_ADMIN', <RecurringTemplateForm />, '/s/new')
    await screen.findByText('Próximas gerações')
    await new Promise((r) => setTimeout(r, 100))
    expect(screen.queryByText(/todo dia 20/)).toBeNull()
    expect(screen.queryByText(/criada \d/)).toBeNull()
  })

  it('a failed generation cannot be repeated without the links: the API would refuse an empty list', async () => {
    server.use(failAll())
    server.use(
      http.get(`${API}/recurring-templates/t1`, () => HttpResponse.json(template)),
      http.get(`${API}/recurring-templates/failed-generations`, () => HttpResponse.json([{ templateId: 't1', templateTitle: 'ICMS', clientId: 'c1', clientName: 'Padaria', duePeriod: '2027-01', dueMonth: '2027-01', errorMessage: 'Erro', retryable: true }])),
    )
    renderAt('ORG_ADMIN', <RecurringTemplateManage />, '/t/:id', '/t/t1')
    expect(await screen.findByRole('button', { name: 'Gerar novamente' })).toBeDisabled()
  })
})

describe('the office profile that did not load', () => {
  it('cannot be saved: the blank phone would erase the one on record', async () => {
    server.use(failAll())
    renderAt('ORG_ADMIN', <Profile />, '/app/settings/profile')
    await screen.findAllByText(/Não foi possível carregar/)
    const name = screen.queryByLabelText(/^Nome/)
    if (name) await userEvent.type(name, 'Ana Lima')
    const save = screen.queryByRole('button', { name: 'Salvar alterações' })
    if (save) expect(save).toBeDisabled()
  })
})

describe('the portal without the list of companies', () => {
  it('says so in place of the pages, and the page opens after trying again', async () => {
    server.use(failAll())
    renderAt('CLIENT', <ReceivedDocuments />, '/portal/documents')
    expect(await screen.findByText('Não foi possível carregar os dados da sua empresa.')).toBeInTheDocument()
    expect(screen.queryByText('Nenhum documento')).toBeNull()
    server.use(http.get(`${API}/portal/documents`, () => HttpResponse.json([])), http.get(`${API}/portal/documents/departments`, () => HttpResponse.json([])), companies)
    await userEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }))
    expect(await screen.findByRole('heading', { name: 'Documentos recebidos' })).toBeInTheDocument()
  })
})

describe('the company the portal pages open with', () => {
  it.each([['none chosen before', null], ['one they no longer have', 'gone']])('is there from the first moment (%s): without it the page would look empty', async (_case, stored) => {
    if (stored) localStorage.setItem('portal-client-id', stored)
    else localStorage.removeItem('portal-client-id')
    const seen: string[] = []
    function Page() { seen.push(usePortalClient().clientId); return <p>página</p> }
    server.use(companies, failAll())
    renderAt('CLIENT', <Page />, '/portal/documents')
    await screen.findByText('página')
    expect(new Set(seen)).toEqual(new Set(['c1']))
  })
})

describe('a record that does not exist', () => {
  it.each<Case>([
    ['Processo não encontrado.', <Board />, '/app/board/:boardId', '/app/board/b1'],
    ['Não encontramos o modelo de OS.', <OSModelForm />, '/s/:id', '/s/1'],
  ])('is not taken for a failure: %s', async (text, element, path, url) => {
    server.use(failAll(404))
    renderAt('ORG_ADMIN', element, path, url)
    expect(await screen.findByText(text)).toBeInTheDocument()
    expect(screen.queryByText('Verifique sua conexão e tente de novo.')).toBeNull()
  })
})
