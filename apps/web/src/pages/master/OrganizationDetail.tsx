import { useState } from 'react'
import { useParams, Link } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { BillingBadge, type BillingMode } from '@/components/master/BillingBadge'
import { askConfirm } from '@/components/ui/app-dialogs'
import { formatPrice } from '@/lib/money'
import { mensagemDeErro } from '@/lib/utils'
import { LoadError } from '@/components/ui/load-error'

interface OrgUser {
  id: string
  name: string
  email: string
  role: string
}

interface OrgDetail {
  id: string
  name: string
  email: string
  planId: string
  planName: string
  subscriptionStatus: string
  clientsCount: number
  usersCount: number
  users: OrgUser[]
  billingMode: BillingMode
  hasAsaasSubscription: boolean
  manualNextDueDate: string | null
}

const ROLE_LABEL: Record<string, string> = {
  MASTER: 'Master', ORG_ADMIN: 'Admin', ORG_MANAGER: 'Gerente', ORG_MEMBER: 'Colaborador',
}

export default function MasterOrganizationDetail() {
  const { id } = useParams<{ id: string }>()
  const [resetPassword, setResetPassword] = useState<string | null>(null)

  const orgQuery = useQuery<OrgDetail>({
    queryKey: ['master', 'organizations', id],
    queryFn: () => api.get(`/master/organizations/${id}`).then((r) => r.data as OrgDetail),
  })
  const { data: org, isLoading } = orgQuery

  const resetMutation = useMutation({
    mutationFn: (userId: string) =>
      api.post(`/master/organizations/${id}/users/${userId}/reset-password`)
        .then((r) => r.data as { temporaryPassword: string }),
    onSuccess: (data) => setResetPassword(data.temporaryPassword),
    onError: () => toast.error('Erro ao redefinir senha'),
  })

  if (orgQuery.isLoadingError) return <LoadError what="o escritório" query={orgQuery} />
  if (isLoading || !org) return <div className="p-8 text-muted-foreground">Carregando...</div>

  return (
    <div className="p-8">
      <Link to="/master/organizations" className="text-sm text-accent hover:underline">
        ← Voltar
      </Link>
      <h1 className="text-xl font-bold text-foreground mt-2 mb-1">{org.name}</h1>
      <p className="text-sm text-muted-foreground mb-6">{org.email} · {org.planName}</p>

      <Card className="mb-6">
        <CardContent className="p-4 flex gap-6 text-sm">
          <div><span className="text-muted-foreground">Status:</span> <Badge>{org.subscriptionStatus}</Badge></div>
          <div><span className="text-muted-foreground">Clientes:</span> {org.clientsCount}</div>
          <div><span className="text-muted-foreground">Usuários:</span> {org.usersCount}</div>
          <div className="flex items-center gap-2"><span className="text-muted-foreground">Cobrança:</span> <BillingBadge billingMode={org.billingMode} manualNextDueDate={org.manualNextDueDate} /></div>
        </CardContent>
      </Card>

      <ChangePlan org={org} />

      {org.billingMode === 'MANUAL' && <ManualDueDate orgId={org.id} current={org.manualNextDueDate} />}

      <h2 className="text-sm font-semibold text-foreground mb-3">Usuários</h2>
      <Card>
        <CardContent className="p-0">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border bg-neutral-bg">
                {['Nome', 'E-mail', 'Perfil', 'Ações'].map((h) => (
                  <th key={h} className="text-left px-4 py-3 font-medium text-muted-foreground">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {org.users.map((u) => (
                <tr key={u.id} className="border-b border-border last:border-0">
                  <td className="px-4 py-3 font-medium text-foreground">{u.name}</td>
                  <td className="px-4 py-3 text-muted-foreground text-xs">{u.email}</td>
                  <td className="px-4 py-3 text-foreground">{ROLE_LABEL[u.role] ?? u.role}</td>
                  <td className="px-4 py-3">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={resetMutation.isPending}
                      onClick={() => resetMutation.mutate(u.id)}
                    >
                      Redefinir senha
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>

      <Dialog open={!!resetPassword} onOpenChange={(open) => { if (!open) setResetPassword(null) }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Senha redefinida</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 mt-2">
            <p className="text-sm text-muted-foreground">
              Nova senha temporária — repasse para o usuário agora, ela não será mostrada novamente:
            </p>
            <div className="flex items-center gap-2">
              <code className="flex-1 bg-neutral-bg rounded px-3 py-2 text-sm font-mono">{resetPassword}</code>
              <Button
                type="button"
                variant="outline"
                onClick={() => { navigator.clipboard.writeText(resetPassword!); toast.success('Copiado') }}
              >
                Copiar
              </Button>
            </div>
            <div className="flex justify-end pt-2">
              <Button onClick={() => setResetPassword(null)} className="bg-accent hover:bg-accent-hover text-accent-foreground">
                Fechar
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}

interface Plan { id: string; name: string; maxClients: number; priceMonthly: number | string; isActive: boolean }

function ChangePlan({ org }: { org: OrgDetail }) {
  const qc = useQueryClient()
  const [planId, setPlanId] = useState('')
  const plansQuery = useQuery<Plan[]>({ queryKey: ['master', 'plans'], queryFn: () => api.get('/master/plans').then((r) => r.data as Plan[]) })
  const options = (plansQuery.data ?? []).filter((p) => p.isActive && p.id !== org.planId)
  const save = useMutation({
    mutationFn: () => api.patch(`/master/organizations/${org.id}`, { planId }).then((r) => r.data as { chargesUpdated: boolean | null }),
    onSuccess: ({ chargesUpdated }) => {
      toast.success('Plano alterado')
      if (chargesUpdated === false) toast.warning('Não deu para confirmar o valor das cobranças já emitidas dos próximos meses. Confira no Asaas.', { duration: Infinity })
      setPlanId('')
      qc.invalidateQueries({ queryKey: ['master'] })
    },
    onError: (err) => toast.error(mensagemDeErro(err, 'Erro ao trocar o plano')),
  })
  async function change() {
    const plan = options.find((p) => p.id === planId)
    if (!plan) return
    const charge = org.billingMode === 'MANUAL'
      ? 'A cobrança é por acordo direto: combine o valor com o escritório.'
      : !org.hasAsaasSubscription ? 'O escritório não tem assinatura no Asaas: nenhuma cobrança muda.'
      : `A cobrança deste mês não muda, e a partir do mês que vem o valor no Asaas é ${formatPrice(plan.priceMonthly)}.`
    if (await askConfirm({ title: `Trocar ${org.name} para o plano ${plan.name}?`, description: `O limite de clientes muda agora. ${charge}`, confirmLabel: 'Trocar plano' })) save.mutate()
  }
  if (plansQuery.isLoadingError) return <LoadError what="os planos" query={plansQuery} />
  return (
    <Card className="mb-6">
      <CardContent className="p-4 flex flex-wrap items-end gap-3 text-sm">
        <div className="space-y-1">
          <Label htmlFor="new-plan">Trocar plano</Label>
          <select
            id="new-plan"
            value={planId}
            onChange={(e) => setPlanId(e.target.value)}
            className="h-9 w-full sm:w-80 rounded-md border border-border bg-surface text-foreground px-3 text-sm"
          >
            <option value="">Escolha o novo plano</option>
            {options.map((p) => <option key={p.id} value={p.id}>{p.name}, {formatPrice(p.priceMonthly)}, até {p.maxClients} clientes</option>)}
          </select>
        </div>
        <Button size="sm" onClick={() => void change()} disabled={!planId || save.isPending}>Trocar plano</Button>
      </CardContent>
    </Card>
  )
}

// Direct agreement: the Master keeps the next due date (a reminder on the panel, never a block)
function ManualDueDate({ orgId, current }: { orgId: string; current: string | null }) {
  const qc = useQueryClient()
  const [value, setValue] = useState(current ? current.slice(0, 10) : '')
  const save = useMutation({
    mutationFn: () => api.patch(`/master/organizations/${orgId}`, { manualNextDueDate: value || null }),
    onSuccess: () => {
      toast.success('Vencimento salvo')
      qc.invalidateQueries({ queryKey: ['master', 'organizations'] })
    },
    onError: (err) => toast.error(mensagemDeErro(err, 'Erro ao salvar o vencimento')),
  })
  return (
    <Card className="mb-6">
      <CardContent className="p-4 flex flex-wrap items-end gap-3 text-sm">
        <div className="space-y-1">
          <Label htmlFor="manual-due">Próximo vencimento do acerto</Label>
          <Input id="manual-due" type="date" value={value} onChange={(e) => setValue(e.target.value)} className="w-44" />
        </div>
        <Button size="sm" onClick={() => save.mutate()} disabled={save.isPending}>Salvar vencimento</Button>
        <p className="text-xs text-muted-foreground basis-full">Vazio = sem vencimento. Ao receber, avance para o próximo mês.</p>
      </CardContent>
    </Card>
  )
}
