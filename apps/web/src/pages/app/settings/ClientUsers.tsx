import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Plus, Send, UserCog } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { cn, mensagemDeErro } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { PageHeader, SETTINGS_BACK } from '@/components/ui/page-header'
import { EditLink, ListTable, StatusTag } from '@/components/ui/list-table'
import { ActionMenu } from '@/components/ui/action-menu'
import { SearchField } from '@/components/ui/search-field'
import { askConfirm } from '@/components/ui/app-dialogs'
import type { ClientUser, InviteDelivery } from '@/types'
import { InviteSentDialog, type InviteResult } from '@/components/InviteSentDialog'
import { invitesToast, type PendingInvitesAnswer } from '@/pages/app/clients/clientImportStatus'

// The accesses of a contact grouped by company: "ACME — Fiscal, Pessoal"
function byCompany(u: ClientUser): { id: string; name: string; departments: string[] }[] {
  const map = new Map<string, { id: string; name: string; departments: string[] }>()
  for (const a of u.accesses) {
    const entry = map.get(a.client.id) ?? { id: a.client.id, name: a.client.name, departments: [] }
    entry.departments.push(a.department.name)
    map.set(a.client.id, entry)
  }
  return [...map.values()].sort((x, y) => x.name.localeCompare(y.name, 'pt-BR'))
}

const neverInvited = (u: ClientUser) => u.isActive && !!u.invitePending && !u.inviteSent
const contacts = (n: number) => (n === 1 ? '1 contato' : `${n} contatos`)

// Configurações › Acessos ao portal: who, on the client side, follows the processes
export default function ClientUsers() {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const [search, setSearch] = useState('')
  const [invite, setInvite] = useState<InviteResult | null>(null)

  const { data: clientUsers = [], isLoading } = useQuery<ClientUser[]>({
    queryKey: ['client-users'],
    queryFn: () => api.get('/client-users').then((r) => r.data),
  })
  const shown = useMemo(() => {
    const q = search.toLowerCase().trim()
    if (!q) return clientUsers
    return clientUsers.filter((u) =>
      u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q) || u.accesses.some((a) => a.client.name.toLowerCase().includes(q)))
  }, [clientUsers, search])

  const resendMutation = useMutation({
    mutationFn: (u: ClientUser) => api.post<InviteDelivery>(`/client-users/${u.id}/invite`).then((r) => ({ email: u.email, delivery: r.data })),
    onSuccess: (result) => { setInvite(result); qc.invalidateQueries({ queryKey: ['client-users'] }) },
    onError: (err) => toast.error(mensagemDeErro(err, 'Não foi possível reenviar o convite')),
  })

  const waiting = clientUsers.filter(neverInvited).length
  const batchMutation = useMutation({
    mutationFn: () => api.post<PendingInvitesAnswer>('/client-users/invites/send-pending', {}).then((r) => r.data),
    onSuccess: (answer) => {
      const { level, message } = invitesToast(answer)
      toast[level](message)
      qc.invalidateQueries({ queryKey: ['client-users'] })
    },
    onError: (err) => toast.error(mensagemDeErro(err, 'Não foi possível enviar os convites')),
  })

  async function sendBatch() {
    const ok = await askConfirm({
      title: `Enviar o convite de acesso ao portal para ${contacts(waiting)}?`,
      description: 'Quem já foi convidado não recebe de novo.',
      confirmLabel: 'Enviar convites',
    })
    if (ok) batchMutation.mutate()
  }

  const deactivateMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/client-users/${id}`),
    onSuccess: () => { toast.success('Acesso desativado'); qc.invalidateQueries({ queryKey: ['client-users'] }) },
    onError: (err) => toast.error(mensagemDeErro(err, 'Não foi possível desativar o acesso')),
  })

  async function deactivate(u: ClientUser) {
    const ok = await askConfirm({ title: `Desativar o acesso de ${u.name}?`, description: 'A pessoa deixa de entrar no portal. O histórico continua registrado.', confirmLabel: 'Desativar', danger: true })
    if (ok) deactivateMutation.mutate(u.id)
  }

  return (
    <div className="p-4 md:p-6 max-w-6xl">
      <PageHeader
        back={SETTINGS_BACK}
        title="Acessos ao portal"
        description="Quem, de cada cliente, entra no portal para acompanhar os processos, enviar documentos e ver guias. O acesso é por empresa e departamento."
        actions={<Button onClick={() => navigate('/app/settings/client-users/new')} className="gap-1.5"><Plus size={16} aria-hidden /> Novo acesso</Button>}
      />
      {waiting > 0 && (
        <div role="status" aria-label="Contatos sem convite" className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-md bg-warning-bg px-3 py-2 text-sm text-warning-text">
          <span><span className="font-medium">{contacts(waiting)} sem convite</span> — cadastrados sem receber o link para criar a senha.</span>
          <Button size="sm" onClick={() => void sendBatch()} disabled={batchMutation.isPending} className="gap-1.5">
            <Send size={14} aria-hidden /> Enviar convites
          </Button>
        </div>
      )}
      {clientUsers.length > 0 && <SearchField className="mb-3 max-w-sm" label="Buscar acessos" value={search} onChange={setSearch} placeholder="Buscar por pessoa, e-mail ou empresa" />}
      <ListTable<ClientUser>
        label="Acessos ao portal"
        loading={isLoading}
        rows={shown}
        rowKey={(u) => u.id}
        muted={(u) => !u.isActive}
        columns={[
          {
            header: 'Contato', width: 'minmax(0,1.6fr)',
            cell: (u) => (
              <span className="block min-w-0">
                <span className="flex items-center gap-2">
                  <span className="truncate text-sm font-medium text-foreground">{u.name}</span>
                  {!u.isActive && <StatusTag>Inativo</StatusTag>}
                  {u.isActive && u.invitePending && (
                    <span className={cn('flex-shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium', u.inviteSent ? 'bg-info-bg text-info-text' : 'bg-warning-bg text-warning-text')}>
                      {u.inviteSent ? 'Convite enviado' : 'Convite não enviado'}
                    </span>
                  )}
                </span>
                <span className="block truncate text-xs text-muted-foreground">{u.email}</span>
                {u.phone && <span className="block truncate text-xs text-muted-foreground">{u.phone}</span>}
              </span>
            ),
          },
          {
            header: 'Empresas e departamentos', width: 'minmax(0,2.4fr)',
            cell: (u) => (
              <ul className="space-y-0.5">
                {byCompany(u).map((c) => (
                  <li key={c.id} className="flex flex-wrap items-baseline gap-x-2 text-sm">
                    <span className="font-medium text-foreground">{c.name}</span>
                    <span className="text-xs text-muted-foreground">{c.departments.join(', ')}</span>
                  </li>
                ))}
              </ul>
            ),
          },
        ]}
        actions={(u) => (
          <>
            <EditLink to={`/app/settings/client-users/${u.id}/edit`} name={u.name} />
            <ActionMenu label={`Mais ações de ${u.name}`} items={u.isActive ? [
              ...(u.invitePending ? [{ label: u.inviteSent ? 'Reenviar convite' : 'Enviar convite', onSelect: () => resendMutation.mutate(u), disabled: resendMutation.isPending }] : []),
              { label: 'Desativar', onSelect: () => void deactivate(u), danger: true, separated: !!u.invitePending },
            ] : []} />
          </>
        )}
        empty={search ? <p className="text-sm text-muted-foreground">Ninguém encontrado com essa busca.</p> : (
          <div className="flex flex-col items-center gap-2">
            <UserCog size={28} aria-hidden className="text-muted-foreground" />
            <p className="text-sm text-muted-foreground">Cadastre quem, do lado do cliente, vai acompanhar os processos pelo portal.</p>
            <Button size="sm" onClick={() => navigate('/app/settings/client-users/new')}>Cadastrar o primeiro acesso</Button>
          </div>
        )}
      />
      <InviteSentDialog result={invite} onClose={() => setInvite(null)} />
    </div>
  )
}
