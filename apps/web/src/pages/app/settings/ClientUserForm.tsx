import { useEffect, useState } from 'react'
import { useNavigate, useParams, Link } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ArrowLeft, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import type { ClientUser, Client, Department, InviteDelivery } from '@/types'
import { PasswordField } from '@/components/auth/PasswordField'
import { PasswordRules } from '@/components/auth/PasswordRules'
import { passwordOk } from '@/lib/password-policy'
import { cn, mensagemDeErro } from '@/lib/utils'
import { inviteChannelsLabel } from '@/components/InviteSentDialog'
import { useServedDepartments } from '@/hooks/useServedDepartments'
import { useLinkValidity } from '@/lib/link-validity'
import { LoadError, LoadNotice } from '@/components/ui/load-error'

interface AccessRow { clientId: string; departmentId: string }

type AccessMode = 'invite' | 'password'

const ACCESS_OPTIONS: { value: AccessMode; label: string; description: string }[] = [
  {
    value: 'invite',
    label: 'Enviar convite',
    description: 'A pessoa recebe um link por e-mail (e WhatsApp, se informado e ligado no escritório) e cria a própria senha.',
  },
  {
    value: 'password',
    label: 'Definir senha agora',
    description: 'Você cria a senha aqui e repassa para a pessoa.',
  },
]

interface FormState {
  name: string
  email: string
  access: AccessMode
  password: string
  phone: string
  isActive: boolean
  accesses: AccessRow[]
}

const EMPTY_FORM: FormState = { name: '', email: '', access: 'invite', password: '', phone: '', isActive: true, accesses: [] }

export default function ClientUserForm() {
  const linkValidity = useLinkValidity()
  const { id } = useParams<{ id: string }>()
  const isEditing = !!id
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [form, setForm] = useState<FormState>(EMPTY_FORM)
  const [draftClientId, setDraftClientId] = useState('')
  const [draftDepartmentId, setDraftDepartmentId] = useState('')

  const clientUserQuery = useQuery<ClientUser>({
    queryKey: ['client-user', id],
    queryFn: () => api.get(`/client-users/${id}`).then((r) => r.data),
    enabled: isEditing,
  })
  const { data: clientUser, isLoading } = clientUserQuery

  const clientsQuery = useQuery<Client[]>({
    queryKey: ['clients'],
    queryFn: () => api.get('/clients').then((r) => r.data),
  })
  const { data: clients = [] } = clientsQuery

  const departmentsQuery = useQuery<Department[]>({
    queryKey: ['departments'],
    queryFn: () => api.get('/departments').then((r) => r.data),
  })
  const { data: departments = [] } = departmentsQuery
  // Acesso só a departamento que atende o cliente escolhido (a API recusa os demais).
  const { departments: servedDepartments, query: servedQuery } = useServedDepartments(draftClientId || undefined)

  useEffect(() => {
    if (!clientUser) return
    setForm({
      name: clientUser.name, email: clientUser.email, access: 'password', password: '', phone: clientUser.phone ?? '',
      isActive: clientUser.isActive,
      accesses: clientUser.accesses.map((a) => ({ clientId: a.clientId, departmentId: a.departmentId })),
    })
  }, [clientUser])

  // Creating by invite sends no password; editing sends one only when typed
  const sendsPassword = form.access === 'password' && form.password.length > 0
  const passwordInvalid = sendsPassword && !passwordOk(form.password)

  const saveMutation = useMutation({
    mutationFn: () => {
      const payload = {
        name: form.name, email: form.email, isActive: form.isActive,
        accesses: form.accesses,
        ...(sendsPassword ? { password: form.password } : {}),
      }
      // No PATCH (edição), campo vazio precisa virar `null` pra realmente limpar o telefone no
      // banco — `undefined` faz o Prisma ignorar o campo, mantendo o valor antigo. No POST
      // (criação) não há nada a limpar, então `undefined` (omitir do payload) é o correto.
      return isEditing
        ? api.patch<ClientUser & { invite?: InviteDelivery }>(`/client-users/${id}`, { ...payload, phone: form.phone || null }).then((r) => r.data)
        : api.post('/client-users', { ...payload, phone: form.phone || undefined }).then((r) => r.data as ClientUser & { invite?: InviteDelivery })
    },
    onSuccess: (data: { invite?: InviteDelivery }) => {
      const invite = data.invite
      if (invite && (invite.email || invite.whatsapp)) {
        toast.success(`Convite enviado para ${form.email} por ${inviteChannelsLabel(invite)}`)
      } else if (invite) {
        toast.warning('Acesso criado, mas o convite não saiu agora. Use “Reenviar convite” na lista.')
      } else {
        toast.success(isEditing ? 'Usuário atualizado' : 'Usuário criado')
      }
      qc.invalidateQueries({ queryKey: ['client-users'] })
      qc.invalidateQueries({ queryKey: ['client-user', id] })
      navigate('/app/settings/client-users')
    },
    onError: (err: unknown) => toast.error(mensagemDeErro(err, 'Erro ao salvar usuário')),
  })

  function addAccessRow() {
    if (!draftClientId || !draftDepartmentId) return
    if (form.accesses.some((a) => a.clientId === draftClientId && a.departmentId === draftDepartmentId)) return
    setForm((f) => ({ ...f, accesses: [...f.accesses, { clientId: draftClientId, departmentId: draftDepartmentId }] }))
    setDraftClientId('')
    setDraftDepartmentId('')
  }

  // The list has only the active ones; a deactivated one comes with the person's own accesses
  function clientName(id: string) {
    const known = clients.find((c) => c.id === id)?.name
    if (known) return known
    const own = clientUser?.accesses.find((a) => a.clientId === id)?.client
    return own ? `${own.name}${own.isActive ? '' : ' (desativado)'}` : id
  }
  function departmentName(id: string) { return departments.find((d) => d.id === id)?.name ?? id }

  if (clientUserQuery.isLoadingError) return <LoadError what="o acesso" query={clientUserQuery} />
  if (isEditing && isLoading) return <div className="p-6 text-muted-foreground text-sm">Carregando...</div>

  return (
    <div className="p-4 md:p-6 max-w-2xl">
      <div className="flex items-center gap-3 mb-6">
        <Link to="/app/settings/client-users" aria-label="Voltar" className="text-muted-foreground hover:text-foreground">
          <ArrowLeft size={18} />
        </Link>
        <h1 className="text-lg md:text-xl font-bold text-foreground">{isEditing ? 'Editar usuário' : 'Novo usuário'}</h1>
      </div>

      <LoadNotice className="mb-4" queries={[['os clientes', clientsQuery], ['os departamentos', departmentsQuery], ['os departamentos do cliente', servedQuery]]} />

      <form onSubmit={(e) => { e.preventDefault(); saveMutation.mutate() }} className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="cu-name">Nome</Label>
            <Input id="cu-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cu-email">E-mail</Label>
            <Input id="cu-email" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cu-phone">WhatsApp</Label>
            <Input id="cu-phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="(82) 99999-9999" />
          </div>
        </div>

        {!isEditing && (
          <fieldset className="space-y-2">
            <legend className="mb-2 text-sm font-medium text-foreground">Como a pessoa vai entrar</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {ACCESS_OPTIONS.map((o) => {
                const selected = form.access === o.value
                return (
                  <label key={o.value} className={cn('flex cursor-pointer gap-3 rounded-lg border p-3 transition-colors', selected ? 'border-accent bg-info-bg/40' : 'border-border hover:bg-neutral-bg')}>
                    <input type="radio" name="cu-access" value={o.value} checked={selected} onChange={() => setForm({ ...form, access: o.value, password: '' })} className="mt-1 accent-[var(--color-accent)]" />
                    <span>
                      <span className="block text-sm font-medium text-foreground">{o.label}</span>
                      <span className="block text-xs text-muted-foreground">{o.description}{o.value === 'invite' ? ` Vale por ${linkValidity.invite}.` : ''}</span>
                    </span>
                  </label>
                )
              })}
            </div>
          </fieldset>
        )}

        {form.access === 'password' && (
          <div className="space-y-2">
            <div className="space-y-1.5 sm:max-w-sm">
              <Label htmlFor="cu-password">{isEditing ? 'Nova senha (deixe em branco para manter)' : 'Senha'}</Label>
              <PasswordField id="cu-password" autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} aria-describedby="cu-password-rules" />
            </div>
            {(!isEditing || form.password) && <div className="sm:max-w-sm"><PasswordRules id="cu-password-rules" password={form.password} /></div>}
          </div>
        )}

        <label className="flex items-center gap-2 text-sm text-foreground">
          <input type="checkbox" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} />
          Ativo
        </label>

        <div className="pt-2 border-t border-border space-y-2">
          <Label>Clientes e departamentos com acesso</Label>
          <div className="flex gap-2">
            <select aria-label="Cliente" value={draftClientId} onChange={(e) => { setDraftClientId(e.target.value); setDraftDepartmentId('') }} className="h-9 flex-1 rounded-md border border-border bg-surface text-foreground px-2 text-sm">
              <option value="">Cliente</option>
              {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <select aria-label="Departamento" value={draftDepartmentId} onChange={(e) => setDraftDepartmentId(e.target.value)} className="h-9 flex-1 rounded-md border border-border bg-surface text-foreground px-2 text-sm">
              <option value="">{draftClientId ? 'Departamento' : 'Escolha o cliente primeiro'}</option>
              {servedDepartments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
            <Button type="button" variant="outline" onClick={addAccessRow} disabled={!draftClientId || !draftDepartmentId} aria-label="Adicionar acesso">Adicionar</Button>
          </div>

          {form.accesses.length === 0 ? (
            <p className="text-xs text-muted-foreground">Nenhum vínculo adicionado ainda.</p>
          ) : (
            <ul className="space-y-1">
              {form.accesses.map((a, i) => (
                <li key={`${a.clientId}-${a.departmentId}`} className="flex items-center justify-between text-sm bg-neutral-bg rounded px-2 py-1.5">
                  <span>{clientName(a.clientId)} — {departmentName(a.departmentId)}</span>
                  <button type="button" aria-label={`Remover ${clientName(a.clientId)} — ${departmentName(a.departmentId)}`} onClick={() => setForm((f) => ({ ...f, accesses: f.accesses.filter((_, idx) => idx !== i) }))} className="text-muted-foreground hover:text-danger-text">
                    <Trash2 size={12} aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex justify-end gap-2 pt-4 border-t border-border">
          <Button type="button" variant="outline" onClick={() => navigate('/app/settings/client-users')}>Cancelar</Button>
          <Button type="submit" disabled={saveMutation.isPending || !form.name || !form.email || (!isEditing && form.access === 'password' && !passwordOk(form.password)) || passwordInvalid || form.accesses.length === 0}>
            {saveMutation.isPending ? 'Salvando...' : 'Salvar'}
          </Button>
        </div>
      </form>
    </div>
  )
}
