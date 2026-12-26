import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { BillingBadge, type BillingMode } from '@/components/master/BillingBadge'
import { formatPrice } from '@/lib/money'
import { InviteSentDialog, type InviteResult } from '@/components/InviteSentDialog'
import type { InviteDelivery } from '@/types'
import { useLinkValidity } from '@/lib/link-validity'
import { LoadError, LoadNotice } from '@/components/ui/load-error'

interface Org {
  id: string
  name: string
  email: string
  subscriptionStatus: string
  planName: string
  clientsCount: number
  usersCount: number
  billingMode: BillingMode
  manualNextDueDate: string | null
}

interface Plan {
  id: string
  name: string
  priceMonthly: number
}

type CreateOrgForm = {
  name: string
  email: string
  phone: string
  cnpj: string
  planId: string
  adminName: string
  createAsaasSubscription: boolean
  manualNextDueDate: string
  // How the office admin gets in: invite link (default) or a temporary password shown once
  access: 'invite' | 'password'
}

const EMPTY_CREATE_ORG: CreateOrgForm = {
  name: '', email: '', phone: '', cnpj: '', planId: '', adminName: '', createAsaasSubscription: false, manualNextDueDate: '', access: 'invite',
}

const ACCESS_OPTIONS: { value: CreateOrgForm['access']; label: string; description: string }[] = [
  { value: 'invite', label: 'Enviar convite', description: 'O administrador recebe um link por e-mail e cria a própria senha.' },
  { value: 'password', label: 'Gerar senha agora', description: 'O sistema cria uma senha provisória e mostra uma única vez para você repassar.' },
]

const STATUS_LABEL: Record<string, string> = {
  ACTIVE: 'Ativa',
  SUSPENDED: 'Suspensa',
  TRIAL: 'Trial',
  GRACE_PERIOD: 'Carência',
  CANCELLED: 'Cancelada',
}

const STATUS_CLASS: Record<string, string> = {
  ACTIVE: 'bg-success-bg text-success-text hover:bg-success-bg',
  SUSPENDED: 'bg-danger-bg text-danger-text hover:bg-danger-bg',
  TRIAL: 'bg-info-bg text-info-text hover:bg-info-bg',
  GRACE_PERIOD: 'bg-warning-bg text-warning-text hover:bg-warning-bg',
  CANCELLED: 'bg-neutral-bg text-muted-foreground hover:bg-neutral-bg',
}

export default function MasterOrganizations() {
  const linkValidity = useLinkValidity()
  const qc = useQueryClient()

  const [showCreate, setShowCreate] = useState(false)
  const [createForm, setCreateForm] = useState<CreateOrgForm>(EMPTY_CREATE_ORG)
  const [createdPassword, setCreatedPassword] = useState<string | null>(null)
  const [invite, setInvite] = useState<InviteResult | null>(null)

  const plansQuery = useQuery<Plan[]>({
    queryKey: ['organizations', 'plans'],
    queryFn: () => api.get('/organizations/plans').then((r) => r.data as Plan[]),
    enabled: showCreate,
  })
  const { data: plans = [] } = plansQuery

  const createOrgMutation = useMutation({
    mutationFn: () =>
      api.post('/master/organizations', {
        name: createForm.name,
        email: createForm.email,
        phone: createForm.phone || undefined,
        cnpj: createForm.cnpj || undefined,
        planId: createForm.planId,
        adminName: createForm.adminName,
        createAsaasSubscription: createForm.createAsaasSubscription,
        access: createForm.access,
        ...(!createForm.createAsaasSubscription && createForm.manualNextDueDate ? { manualNextDueDate: createForm.manualNextDueDate } : {}),
      }).then((r) => r.data as { temporaryPassword?: string; user?: { email: string }; invite?: InviteDelivery }),
    onSuccess: (data) => {
      toast.success('Organização criada com sucesso')
      qc.invalidateQueries({ queryKey: ['master', 'organizations'] })
      if (data.temporaryPassword) {
        setCreatedPassword(data.temporaryPassword)
      } else if (data.invite) {
        // The creation dialog closes; the invite result says where the link went
        setInvite({ email: data.user?.email ?? createForm.email, delivery: data.invite })
        closeCreateDialog()
      }
    },
    onError: () => toast.error('Erro ao criar organização'),
  })

  function closeCreateDialog() {
    setShowCreate(false)
    setCreateForm(EMPTY_CREATE_ORG)
    setCreatedPassword(null)
  }

  const orgsQuery = useQuery<Org[]>({
    queryKey: ['master', 'organizations'],
    queryFn: () => api.get('/master/organizations').then((r) => r.data as Org[]),
  })
  const { data: orgs = [], isLoading } = orgsQuery

  const patchMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: Record<string, string> }) =>
      api.patch(`/master/organizations/${id}`, data),
    onSuccess: () => {
      toast.success('Escritório atualizado')
      qc.invalidateQueries({ queryKey: ['master', 'organizations'] })
    },
    onError: () => toast.error('Erro ao atualizar escritório'),
  })

  if (orgsQuery.isLoadingError) return <LoadError what="os escritórios" query={orgsQuery} />
  if (isLoading) return <div className="p-8 text-muted-foreground">Carregando escritórios...</div>

  return (
    <div className="p-8">
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-xl font-bold text-foreground">
          Escritórios{' '}
          <span className="text-base font-normal text-muted-foreground">({orgs.length})</span>
        </h1>
        <Button onClick={() => setShowCreate(true)} className="bg-accent hover:bg-accent-hover text-accent-foreground">
          + Criar organização
        </Button>
      </div>

      <Card>
        <CardContent className="p-0">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border bg-neutral-bg">
                {['Nome', 'E-mail', 'Plano', 'Status', 'Cobrança', 'Clientes', 'Usuários', 'Ações'].map((h) => (
                  <th key={h} className="text-left px-4 py-3 font-medium text-muted-foreground">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {orgs.map((org) => (
                <tr key={org.id} className="border-b border-border last:border-0">
                  <td className="px-4 py-3 font-medium text-foreground">
                    <Link to={`/master/organizations/${org.id}`} className="hover:underline">
                      {org.name}
                    </Link>
                  </td>
                  <td className="px-4 py-3 text-muted-foreground text-xs">{org.email}</td>
                  <td className="px-4 py-3 text-foreground">{org.planName}</td>
                  <td className="px-4 py-3">
                    <Badge className={STATUS_CLASS[org.subscriptionStatus] ?? 'bg-neutral-bg text-muted-foreground'}>
                      {STATUS_LABEL[org.subscriptionStatus] ?? org.subscriptionStatus}
                    </Badge>
                  </td>
                  <td className="px-4 py-3"><BillingBadge billingMode={org.billingMode} manualNextDueDate={org.manualNextDueDate} /></td>
                  <td className="px-4 py-3 text-foreground">{org.clientsCount}</td>
                  <td className="px-4 py-3 text-foreground">{org.usersCount}</td>
                  <td className="px-4 py-3">
                    {org.subscriptionStatus !== 'SUSPENDED' ? (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 text-danger-text border-danger-text/30 hover:bg-danger-bg"
                        disabled={patchMutation.isPending}
                        onClick={() =>
                          patchMutation.mutate({
                            id: org.id,
                            data: { subscriptionStatus: 'SUSPENDED' },
                          })
                        }
                      >
                        Suspender
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 text-success-text border-success-text/30 hover:bg-success-bg"
                        disabled={patchMutation.isPending}
                        onClick={() =>
                          patchMutation.mutate({
                            id: org.id,
                            data: { subscriptionStatus: 'ACTIVE' },
                          })
                        }
                      >
                        Reativar
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>

      <InviteSentDialog
        result={invite}
        onClose={() => setInvite(null)}
        // An office admin has no "Reenviar convite": they can ask for a new link themselves, or the master resets
        ifMissing="Se não chegar ou vencer, o administrador usa “Esqueci minha senha” no login, ou você usa “Redefinir senha” no detalhe do escritório."
      />

      <Dialog open={showCreate} onOpenChange={(open) => { if (!open) closeCreateDialog() }}>
        <DialogContent className="sm:max-w-md max-h-[90vh] overflow-y-auto">
          {createdPassword ? (
            <>
              <DialogHeader>
                <DialogTitle>Organização criada</DialogTitle>
              </DialogHeader>
              <div className="space-y-3 mt-2">
                <p className="text-sm text-muted-foreground">
                  Senha temporária do administrador — repasse para o escritório agora,
                  ela não será mostrada novamente:
                </p>
                <div className="flex items-center gap-2">
                  <code className="flex-1 bg-neutral-bg rounded px-3 py-2 text-sm font-mono">
                    {createdPassword}
                  </code>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => { navigator.clipboard.writeText(createdPassword); toast.success('Copiado') }}
                  >
                    Copiar
                  </Button>
                </div>
                <div className="flex justify-end pt-2">
                  <Button onClick={closeCreateDialog} className="bg-accent hover:bg-accent-hover text-accent-foreground">
                    Fechar
                  </Button>
                </div>
              </div>
            </>
          ) : (
            <>
              <DialogHeader>
                <DialogTitle>Criar organização</DialogTitle>
              </DialogHeader>
              <LoadNotice queries={[['os planos', plansQuery]]} />
              <div className="space-y-3 mt-2">
                <div className="space-y-1">
                  <Label htmlFor="o-name">Nome do escritório *</Label>
                  <Input id="o-name" value={createForm.name} onChange={(e) => setCreateForm({ ...createForm, name: e.target.value })} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="o-email">E-mail *</Label>
                  <Input id="o-email" type="email" value={createForm.email} onChange={(e) => setCreateForm({ ...createForm, email: e.target.value })} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="o-phone">Telefone</Label>
                  <Input id="o-phone" value={createForm.phone} onChange={(e) => setCreateForm({ ...createForm, phone: e.target.value })} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="o-plan">Plano *</Label>
                  <select
                    id="o-plan"
                    value={createForm.planId}
                    onChange={(e) => setCreateForm({ ...createForm, planId: e.target.value })}
                    className="flex h-9 w-full rounded-md border border-border bg-surface text-foreground px-3 py-1 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    <option value="">Selecione um plano</option>
                    {plans.map((p) => (
                      <option key={p.id} value={p.id}>{p.name} — {formatPrice(p.priceMonthly)}/mês</option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="o-admin-name">Nome do administrador *</Label>
                  <Input id="o-admin-name" value={createForm.adminName} onChange={(e) => setCreateForm({ ...createForm, adminName: e.target.value })} />
                </div>
                <fieldset className="space-y-2">
                  <legend className="text-sm font-medium text-foreground">Acesso do administrador</legend>
                  {ACCESS_OPTIONS.map((o) => (
                    <label key={o.value} className={`flex cursor-pointer gap-3 rounded-lg border p-3 ${createForm.access === o.value ? 'border-accent bg-info-bg/40' : 'border-border'}`}>
                      <input type="radio" name="o-access" value={o.value} checked={createForm.access === o.value} onChange={() => setCreateForm({ ...createForm, access: o.value })} className="mt-1" />
                      <span>
                        <span className="block text-sm font-medium text-foreground">{o.label}</span>
                        <span className="block text-xs text-muted-foreground">{o.description}{o.value === 'invite' ? ` Vale por ${linkValidity.invite}.` : ''}</span>
                      </span>
                    </label>
                  ))}
                </fieldset>
                <div className="flex items-center gap-2">
                  <input
                    id="o-asaas"
                    type="checkbox"
                    checked={createForm.createAsaasSubscription}
                    onChange={(e) => setCreateForm({ ...createForm, createAsaasSubscription: e.target.checked })}
                  />
                  <Label htmlFor="o-asaas">Também criar assinatura na Asaas</Label>
                </div>
                {!createForm.createAsaasSubscription && (
                  <div className="space-y-1">
                    <Label htmlFor="o-manual-due">Próximo vencimento do acerto</Label>
                    <Input id="o-manual-due" type="date" value={createForm.manualNextDueDate} onChange={(e) => setCreateForm({ ...createForm, manualNextDueDate: e.target.value })} />
                    <p className="text-xs text-muted-foreground">Sem Asaas o escritório paga por acerto direto. Opcional: só lembra você no painel.</p>
                  </div>
                )}
                {createForm.createAsaasSubscription && (
                  <div className="space-y-1">
                    <Label htmlFor="o-cnpj">CNPJ *</Label>
                    <Input id="o-cnpj" value={createForm.cnpj} onChange={(e) => setCreateForm({ ...createForm, cnpj: e.target.value })} />
                  </div>
                )}
                {createOrgMutation.isError && (
                  <p className="text-sm text-danger-text">Erro ao criar organização. Verifique os dados.</p>
                )}
                <div className="flex justify-end gap-2 pt-2">
                  <Button variant="outline" onClick={closeCreateDialog}>Cancelar</Button>
                  <Button
                    onClick={() => createOrgMutation.mutate()}
                    disabled={
                      createOrgMutation.isPending ||
                      !createForm.name || !createForm.email || !createForm.planId || !createForm.adminName ||
                      (createForm.createAsaasSubscription && !createForm.cnpj)
                    }
                    className="bg-accent hover:bg-accent-hover text-accent-foreground"
                  >
                    {createOrgMutation.isPending ? 'Criando...' : 'Criar'}
                  </Button>
                </div>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
