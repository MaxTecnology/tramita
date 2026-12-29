import { PasswordField } from '@/components/auth/PasswordField'
import { PasswordRules } from '@/components/auth/PasswordRules'
import { passwordOk } from '@/lib/password-policy'
import { useState, useEffect } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useAuth } from '@/hooks/useAuth'
import { Panel, PortalPage } from '@/components/portal/ui'
import { ThemeToggle } from '@/components/shared/ThemeToggle'
import { changePassword } from '@/lib/change-password'
import { mensagemDeErro } from '@/lib/utils'
import { LoadNotice } from '@/components/ui/load-error'

interface Profile {
  id: string; name: string; email: string; phone: string | null
}

export default function PortalProfile() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const [form, setForm] = useState({ name: '', phone: '' })
  const [pwForm, setPwForm] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' })
  const [pwError, setPwError] = useState('')

  const profileQuery = useQuery<Profile>({
    queryKey: ['my-profile'],
    queryFn: () => api.get('/auth/me').then((r) => r.data),
  })
  const { data: profile } = profileQuery

  useEffect(() => {
    if (profile) setForm({ name: profile.name, phone: profile.phone ?? '' })
  }, [profile])

  const profileMutation = useMutation({
    mutationFn: () => api.patch('/auth/me', {
      name: form.name || undefined,
      phone: form.phone || null,
    }).then((r) => r.data),
    onSuccess: () => {
      toast.success('Perfil atualizado')
      queryClient.invalidateQueries({ queryKey: ['my-profile'] })
    },
    onError: (err) => toast.error(mensagemDeErro(err, 'Erro ao atualizar perfil')),
  })

  const pwMutation = useMutation({
    mutationFn: () => changePassword(pwForm.currentPassword, pwForm.newPassword),
    onSuccess: () => {
      toast.success('Senha alterada com sucesso')
      setPwForm({ currentPassword: '', newPassword: '', confirmPassword: '' })
      setPwError('')
    },
    onError: (err: any) => {
      setPwError(err?.response?.data?.message ?? 'Erro ao alterar senha')
    },
  })

  function handleChangePw() {
    if (!passwordOk(pwForm.newPassword)) {
      setPwError('A nova senha ainda não cumpre todas as regras.')
      return
    }
    if (pwForm.newPassword !== pwForm.confirmPassword) {
      setPwError('As senhas não coincidem.')
      return
    }
    setPwError('')
    pwMutation.mutate()
  }

  return (
    <PortalPage title="Meu perfil" subtitle={[user?.name, user?.orgName && `cliente de ${user.orgName}`].filter(Boolean).join(', ')}>
      <LoadNotice queries={[['seus dados', profileQuery]]} />

      <div className="grid items-start gap-5 lg:grid-cols-2">
        <Panel title="Meus dados">
          <form onSubmit={(e) => { e.preventDefault(); profileMutation.mutate() }} className="flex flex-col gap-3.5">
            <div className="space-y-1.5">
              <Label htmlFor="p-name">Nome</Label>
              <Input id="p-name" autoComplete="name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="p-email">E-mail (não pode ser alterado)</Label>
              <Input id="p-email" value={profile?.email ?? ''} disabled className="cursor-not-allowed bg-neutral-bg text-muted-foreground" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="p-phone">Telefone</Label>
              <Input id="p-phone" type="tel" autoComplete="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="(82) 99999-9999" />
            </div>
            <Button type="submit" disabled={!profile || profileMutation.isPending || !form.name}>
              {profileMutation.isPending ? 'Salvando...' : 'Salvar alterações'}
            </Button>
          </form>
        </Panel>

        <div className="flex flex-col gap-5">
          <Panel title="Senha">
            <form onSubmit={(e) => { e.preventDefault(); handleChangePw() }} className="flex flex-col gap-3.5">
              <div className="space-y-1.5">
                <Label htmlFor="pw-current">Senha atual</Label>
                <Input id="pw-current" type="password" autoComplete="current-password" value={pwForm.currentPassword} onChange={(e) => setPwForm({ ...pwForm, currentPassword: e.target.value })} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="pw-new">Nova senha</Label>
                <PasswordField id="pw-new" autoComplete="new-password" value={pwForm.newPassword} onChange={(e) => setPwForm({ ...pwForm, newPassword: e.target.value })} aria-describedby={pwForm.newPassword ? 'pw-rules' : undefined} />
                {pwForm.newPassword && <PasswordRules id="pw-rules" password={pwForm.newPassword} />}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="pw-confirm">Confirmar nova senha</Label>
                <Input id="pw-confirm" type="password" autoComplete="new-password" value={pwForm.confirmPassword} onChange={(e) => setPwForm({ ...pwForm, confirmPassword: e.target.value })} />
              </div>
              {pwError && <p role="alert" className="text-sm text-danger-text">{pwError}</p>}
              <Button type="submit" variant="outline" className="text-accent" disabled={pwMutation.isPending || !pwForm.currentPassword || !pwForm.newPassword}>
                {pwMutation.isPending ? 'Alterando...' : 'Alterar senha'}
              </Button>
            </form>
          </Panel>
          <Panel title="Aparência">
            <p className="mb-3 text-sm text-muted-foreground">Claro, escuro ou automático (segue o seu aparelho).</p>
            <ThemeToggle showLabels />
          </Panel>
        </div>
      </div>
    </PortalPage>
  )
}
