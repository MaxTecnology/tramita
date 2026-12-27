import { Bell, ClipboardList, LayoutGrid, LogOut, User } from 'lucide-react'
import { useAuth } from '@/hooks/useAuth'
import { ThemeToggle } from '@/components/shared/ThemeToggle'
import { PortalPage, Panel, Row } from '@/components/portal/ui'
import { useLogout } from '@/components/portal/useLogout'

const icon = 'shrink-0 text-accent'

// Phone: what does not fit the bottom bar
export default function PortalMore() {
  const { user } = useAuth()
  const logout = useLogout()
  return (
    <PortalPage title="Mais" subtitle={user?.name}>
      <ul className="divide-y divide-border rounded-lg bg-surface px-4 py-1">
        <li><Row to="/portal/board" lead={<LayoutGrid size={24} aria-hidden className={icon} />} title="Processos" detail="O andamento do que o escritório faz para você" /></li>
        <li><Row to="/portal/requests" lead={<ClipboardList size={24} aria-hidden className={icon} />} title="Solicitações" detail="Peça um serviço e acompanhe a resposta" /></li>
        <li><Row to="/portal/notifications" lead={<Bell size={24} aria-hidden className={icon} />} title="Notificações" detail="Tudo o que o escritório avisou" /></li>
        <li><Row to="/portal/profile" lead={<User size={24} aria-hidden className={icon} />} title="Meus dados e senha" detail="Nome, telefone e senha" /></li>
      </ul>
      <Panel title="Aparência">
        <ThemeToggle showLabels />
      </Panel>
      <button type="button" onClick={() => void logout()} className="flex min-h-12 items-center gap-3 rounded-lg bg-surface px-4 text-[15px] font-bold text-danger-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
        <LogOut size={22} aria-hidden /> Sair
      </button>
    </PortalPage>
  )
}
