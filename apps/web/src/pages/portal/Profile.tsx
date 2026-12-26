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
import { Lock, Mail } from 'lucide-react'
import { ThemeToggle } from '@/components/shared/ThemeToggle'
import { changePassword } from '@/lib/change-password'
import { LoadNotice } from '@/components/ui/load-error'

interface Profile {
  id: string; name: string; email: string; phone: string | null
}

function getInitials(name: string): string {
  return name.split(' ').slice(0, 2).map((n) => n[0]).join('').toUpperCase()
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
      phone: form.phone || undefined,
    }).then((r) => r.data),
    onSuccess: () => {
      toast.success('Perfil atualizado')
      queryClient.invalidateQueries({ queryKey: ['my-profile'] })
    },
    onError: () => toast.error('Erro ao atualizar perfil'),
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
    <div className="p-4 md:p-6 max-w-lg space-y-6">
      <div>
        <h1 className="text-lg md:text-xl font-bold text-foreground">Meu Perfil</h1>
        <p className="text-sm text-muted-foreground mt-1">Gerencie suas informações pessoais e senha.</p>
      </div>

      {/* Tema (no celular o menu lateral não aparece: a escolha fica aqui) */}
      <div className="bg-surface rounded-xl border border-border shadow-sm p-4 space-y-2">
        <p className="text-sm font-semibold text-foreground">Aparência</p>
        <p className="text-xs text-muted-foreground">Claro, escuro ou automático (segue o seu aparelho).</p>
        <ThemeToggle className="max-w-xs" />
      </div>

      <LoadNotice queries={[['seus dados', profileQuery]]} />

      {/* Dados pessoais */}
      <div className="bg-surface rounded-xl border border-border shadow-sm overflow-hidden">
        <div className="px-5 py-3 border-b border-border bg-neutral-bg">
          <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Informações pessoais</p>
        </div>
        <div className="px-5 py-5 space-y-4">
          <div className="flex items-center gap-4">
            <div
              className="w-12 h-12 rounded-full flex items-center justify-center text-white font-semibold text-base flex-shrink-0"
              style={{ backgroundColor: '#185FA5' }}
            >
              {user?.name ? getInitials(user.name) : '?'}
            </div>
            <div>
              <p className="text-sm font-semibold text-foreground">{profile?.name ?? user?.name}</p>
              {user?.orgName && <p className="text-xs text-muted-foreground">{user.orgName}</p>}
            </div>
          </div>

          <div className="space-y-1">
            <Label htmlFor="p-name">Nome</Label>
            <Input id="p-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </div>

          <div className="space-y-1">
            <Label htmlFor="p-email">E-mail</Label>
            <div className="relative">
              <Mail size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input id="p-email" value={profile?.email ?? ''} disabled className="pl-8 bg-neutral-bg text-muted-foreground cursor-not-allowed" />
            </div>
            <p className="text-xs text-muted-foreground">O e-mail não pode ser alterado.</p>
          </div>

          <div className="space-y-1">
            <Label htmlFor="p-phone">Telefone</Label>
            <Input id="p-phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="(82) 99999-9999" />
          </div>

          <div className="flex justify-end pt-1">
            <Button
              onClick={() => profileMutation.mutate()}
              disabled={!profile || profileMutation.isPending || !form.name}
              className="bg-accent hover:bg-accent-hover text-accent-foreground"
            >
              {profileMutation.isPending ? 'Salvando...' : 'Salvar alterações'}
            </Button>
          </div>
        </div>
      </div>

      {/* Alterar senha */}
      <div className="bg-surface rounded-xl border border-border shadow-sm overflow-hidden">
        <div className="px-5 py-3 border-b border-border bg-neutral-bg">
          <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Alterar senha</p>
        </div>
        <div className="px-5 py-5 space-y-4">
          <div className="space-y-1">
            <Label htmlFor="pw-current">Senha atual</Label>
            <div className="relative">
              <Lock size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input
                id="pw-current"
                type="password"
                value={pwForm.currentPassword}
                onChange={(e) => setPwForm({ ...pwForm, currentPassword: e.target.value })}
                className="pl-8"
              />
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="pw-new">Nova senha</Label>
            <PasswordField id="pw-new" autoComplete="new-password" value={pwForm.newPassword} onChange={(e) => setPwForm({ ...pwForm, newPassword: e.target.value })} aria-describedby={pwForm.newPassword ? 'pw-rules' : undefined} />
            {pwForm.newPassword && <PasswordRules id="pw-rules" password={pwForm.newPassword} />}
          </div>
          <div className="space-y-1">
            <Label htmlFor="pw-confirm">Confirmar nova senha</Label>
            <Input id="pw-confirm" type="password" value={pwForm.confirmPassword} onChange={(e) => setPwForm({ ...pwForm, confirmPassword: e.target.value })} />
          </div>
          {pwError && <p role="alert" className="text-sm text-danger-text">{pwError}</p>}
          <div className="flex justify-end pt-1">
            <Button
              onClick={handleChangePw}
              disabled={pwMutation.isPending || !pwForm.currentPassword || !pwForm.newPassword}
              className="bg-accent hover:bg-accent-hover text-accent-foreground"
            >
              {pwMutation.isPending ? 'Alterando...' : 'Alterar senha'}
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
