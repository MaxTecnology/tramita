import { createContext, useContext, useState, useEffect, useLayoutEffect } from 'react'
import { Link, Outlet, NavLink, useLocation } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { useAuth } from '@/hooks/useAuth'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'
import { ClipboardList, FileText, Home, LayoutGrid, LogOut, Menu, MessageSquare, Upload, User } from 'lucide-react'
import { NotificationBell } from '@/components/shared/NotificationBell'
import { useInboxStream } from '@/hooks/useInboxStream'
import { CountBadge, OfficeMark } from '@/components/portal/ui'
import { usePortalConversations, usePortalHome, usePortalOffice } from '@/components/portal/data'
import { useLogout } from '@/components/portal/useLogout'
import type { InAppNotification } from '@/components/shared/notifications'
import { TramitaLogo } from '@/components/brand/TramitaLogo'
import { LoadError } from '@/components/ui/load-error'
import { ReadOnly } from '@/components/shared/read-only'

// What the client does most comes first
const areas = [
  { to: '/portal/home', icon: Home, label: 'Início' },
  { to: '/portal/documents', icon: FileText, label: 'Documentos' },
  { to: '/portal/send', icon: Upload, label: 'Enviar' },
  { to: '/portal/conversations', icon: MessageSquare, label: 'Conversas' },
  { to: '/portal/board', icon: LayoutGrid, label: 'Processos' },
  { to: '/portal/requests', icon: ClipboardList, label: 'Solicitações' },
] as const
// On the phone the last two, the notices and the profile live in "Mais"
const phoneTabs = [...areas.slice(0, 4), { to: '/portal/more', icon: Menu, label: 'Mais' }]
const UNDER_MORE = ['/portal/more', '/portal/board', '/portal/requests', '/portal/profile', '/portal/notifications']

// About the person, not about the company selected
const ABOUT_THE_PERSON = ['/portal/more', '/portal/profile', '/portal/notifications']

// closed: the office deactivated the company, whose history is only read
export interface PortalCompany { id: string; name: string; closed?: boolean }

interface PortalClientContextValue {
  clientId: string
  setClientId: (id: string) => void
  clients: PortalCompany[]
}

const PortalClientContext = createContext<PortalClientContextValue | null>(null)

export function usePortalClient(): PortalClientContextValue {
  const ctx = useContext(PortalClientContext)
  if (!ctx) throw new Error('usePortalClient must be used within PortalLayout')
  return ctx
}

const menuItem = (active: boolean) =>
  cn(
    'flex min-h-[46px] w-full items-center gap-3 rounded-xl px-3.5 text-left text-[15px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-count',
    active ? 'bg-band-active font-bold text-white' : 'font-normal text-band-muted hover:bg-band-active/60 hover:text-white',
  )

export default function PortalLayout() {
  const { user } = useAuth()
  const logout = useLogout()
  const { pathname } = useLocation()
  useInboxStream()

  const accessibleClientsQuery = useQuery<PortalCompany[]>({
    queryKey: ['portal-clients'],
    queryFn: () => api.get('/portal/clients').then((r) => r.data),
  })
  const { data: accessibleClients = [] } = accessibleClientsQuery

  const [selectedClientId, setSelectedClientId] = useState<string>(() => localStorage.getItem('portal-client-id') ?? '')

  useEffect(() => {
    if (accessibleClients.length === 0) return
    if (!accessibleClients.some((c) => c.id === selectedClientId)) {
      setSelectedClientId(accessibleClients[0].id)
    }
  }, [accessibleClients])

  useEffect(() => {
    if (selectedClientId) localStorage.setItem('portal-client-id', selectedClientId)
  }, [selectedClientId])

  // A stored id from a company the user no longer accesses (or deleted) is never used (no 404 for a stale
  // company). The first one takes its place in this same render: a page opened without a company would
  // ask for nothing and look empty until the effect above ran
  const validClientId = accessibleClients.some((c) => c.id === selectedClientId) ? selectedClientId : accessibleClients[0]?.id ?? ''

  const readOnly = !ABOUT_THE_PERSON.some((p) => pathname.startsWith(p)) && !!accessibleClients.find((c) => c.id === validClientId)?.closed

  // A notification about another company switches the portal to it before opening
  const openNotification = (n: InAppNotification) => {
    if (n.clientId && accessibleClients.some((c) => c.id === n.clientId)) setSelectedClientId(n.clientId)
  }

  // load-error: without the logo, the name of the office is shown
  const { data: office } = usePortalOffice()
  // load-error: counters on the menu; the pages they open say what failed
  const { data: home } = usePortalHome(validClientId)
  // load-error: counter on the menu; the page it opens says what failed
  const { data: conversations } = usePortalConversations(validClientId)
  // Each one is counted where it is answered: "Enviar" or inside its process
  const pendingIn = (path: string) => home?.todo.filter((t) => t.link.startsWith(path)).length ?? 0
  const pending = (count: number) => (count > 0 ? { count, text: count === 1 ? '1 pendente' : `${count} pendentes` } : undefined)
  const inProcesses = pending(pendingIn('/portal/board'))
  const unread = conversations?.items.filter((c) => c.unread > 0).length ?? 0
  const waiting: Record<string, { count: number; text: string } | undefined> = {
    '/portal/send': pending(pendingIn('/portal/send')),
    '/portal/board': inProcesses,
    '/portal/more': inProcesses,
    '/portal/conversations': unread > 0 ? { count: unread, text: unread === 1 ? '1 não lida' : `${unread} não lidas` } : undefined,
  }
  const nameOf = (to: string, label: string) => (waiting[to] ? `${label}, ${waiting[to].text}` : undefined)

  // Theme of the portal on <html>: dialogs and toasts are rendered outside this tree
  useLayoutEffect(() => {
    document.documentElement.dataset.area = 'portal'
    return () => { delete document.documentElement.dataset.area }
  }, [])

  const onHome = pathname.startsWith('/portal/home')
  const companyPicker = (id: string) => accessibleClients.length > 1 && (
    <select
      id={id}
      aria-label="Empresa"
      value={validClientId}
      onChange={(e) => setSelectedClientId(e.target.value)}
      className="h-11 w-full min-w-0 rounded-[10px] border border-[#3A5478] bg-band-active px-2.5 text-sm font-medium text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-count"
    >
      {accessibleClients.map((c) => <option key={c.id} value={c.id}>{c.closed ? `${c.name} (encerrada)` : c.name}</option>)}
    </select>
  )

  return (
    <PortalClientContext.Provider
      value={{ clientId: validClientId, setClientId: setSelectedClientId, clients: accessibleClients }}
    >
      <div className="flex h-dvh bg-background text-foreground">
        {/* Computer: everything in the side menu */}
        <aside className="hidden w-[248px] shrink-0 flex-col gap-5 overflow-y-auto bg-band px-4 py-5 text-white md:flex">
          <OfficeMark name={user?.orgName} logoUrl={office?.logoUrl} className="self-start" />
          <div>
            <p className="mb-1.5 text-[13px] text-band-muted">Empresa</p>
            {companyPicker('company-menu') || <p className="break-words text-sm font-bold">{accessibleClients[0]?.name}</p>}
          </div>
          <nav aria-label="Menu" className="flex flex-col gap-1">
            {areas.map(({ to, icon: Icon, label }) => (
              <NavLink key={to} to={to} aria-label={nameOf(to, label)} className={({ isActive }) => menuItem(isActive)}>
                <Icon size={20} aria-hidden />
                <span className="flex-1">{label}</span>
                {waiting[to] && <CountBadge>{waiting[to].count}</CountBadge>}
              </NavLink>
            ))}
          </nav>
          <div className="mt-auto flex flex-col gap-1">
            <NavLink to="/portal/profile" className={({ isActive }) => cn(menuItem(isActive), 'text-white')}>
              <User size={20} aria-hidden /> <span className="min-w-0 truncate">{user?.name}</span>
            </NavLink>
            <button type="button" onClick={() => void logout()} className={menuItem(false)}>
              <LogOut size={20} aria-hidden /> Sair
            </button>
            <TramitaLogo className="mt-3 h-5 w-auto self-start px-3.5 text-band-muted" />
          </div>
        </aside>

        {/* The bottom space keeps the content clear of the phone bar */}
        <main className="relative flex min-w-0 flex-1 flex-col overflow-auto pb-[calc(4.5rem+env(safe-area-inset-bottom))] md:pb-0">
          <div className="absolute right-8 top-6 z-40 hidden md:block">
            <NotificationBell base="/portal" onOpen={openNotification} align="right" buttonClassName="flex h-[46px] w-[46px] items-center justify-center rounded-xl bg-surface text-foreground" />
          </div>
          {/* Phone: office, company and bell on every page */}
          <div className="sticky top-0 z-40 flex shrink-0 flex-col gap-3 bg-band px-4 py-2.5 text-white md:hidden">
            <div className="flex items-center gap-3">
              <div className="min-w-0 flex-1">{onHome ? <OfficeMark name={user?.orgName} logoUrl={office?.logoUrl} /> : companyPicker('company-bar') || <OfficeMark name={user?.orgName} logoUrl={office?.logoUrl} />}</div>
              <NotificationBell base="/portal" onOpen={openNotification} align="right" buttonClassName="flex h-11 w-11 items-center justify-center rounded-xl bg-band-active text-white hover:bg-band-active hover:text-white" />
            </div>
            {onHome && companyPicker('company-home')}
          </div>
          {/* Every page but the profile is about the selected company: without the list they would all
              look empty */}
          <div className="flex-1">
            {pathname.startsWith('/portal/profile') ? <Outlet />
              : accessibleClientsQuery.isLoadingError ? <LoadError what="os dados da sua empresa" query={accessibleClientsQuery} />
              : accessibleClientsQuery.isLoading ? <p className="p-6 text-sm text-muted-foreground">Carregando...</p>
              : <ReadOnly value={readOnly}><Outlet /></ReadOnly>}
          </div>
        </main>

        <nav aria-label="Principal" className="fixed inset-x-0 bottom-0 z-50 grid grid-cols-5 border-t border-border bg-surface px-1.5 pb-[env(safe-area-inset-bottom)] md:hidden">
          {phoneTabs.map(({ to, icon: Icon, label }) => {
            const active = to === '/portal/more' ? UNDER_MORE.some((p) => pathname.startsWith(p)) : pathname.startsWith(to)
            return (
              <Link
                key={to}
                to={to}
                aria-label={nameOf(to, label)}
                aria-current={active ? 'page' : undefined}
                className={cn('relative flex h-[4.5rem] min-w-0 flex-col items-center justify-center gap-1 text-[11px]', active ? 'font-bold text-accent' : 'font-medium text-muted-foreground')}
              >
                <Icon size={23} aria-hidden />
                <span>{label}</span>
                {waiting[to] && <span className="absolute left-1/2 top-1.5 ml-1"><CountBadge>{waiting[to].count}</CountBadge></span>}
              </Link>
            )
          })}
        </nav>
      </div>
    </PortalClientContext.Provider>
  )
}
