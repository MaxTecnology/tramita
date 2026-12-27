import { isAxiosError } from 'axios'
import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useLocation } from 'react-router-dom'
import { api } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { homeForRole } from '@/lib/homeForRole'
import { AuthShell } from '@/components/auth/AuthShell'
import { OfficeChoice, type OfficeChoiceData } from '@/components/auth/OfficeChoice'
import { PasswordField } from '@/components/auth/PasswordField'
import { saveSession, type SessionResponse } from '@/lib/session'

export default function Login() {
  const navigate = useNavigate()
  const location = useLocation()
  const successMessage = (location.state as { message?: string } | null)?.message
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [choice, setChoice] = useState<OfficeChoiceData | null>(null)

  // Back from the choice of office: the form is new on the screen, and the password was cleared
  const [returned, setReturned] = useState(false)

  function enter(session: SessionResponse) {
    saveSession(session)
    navigate(homeForRole(session.user.role))
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setError('')
    setLoading(true)
    try {
      const { data } = await api.post<SessionResponse | OfficeChoiceData>('/auth/login', { email, password, chooseOffice: true })
      if ('accounts' in data) {
        setPassword('')
        setChoice(data)
      } else {
        enter(data)
      }
    } catch (err) {
      // Too many wrong tries: the account waits; saying so avoids sending the right password again
      setError(isAxiosError(err) && err.response?.status === 429
        ? (err.response.data as { message?: string } | undefined)?.message ?? 'Muitas tentativas. Tente de novo em alguns minutos.'
        : 'E-mail ou senha inválidos')
    } finally {
      setLoading(false)
    }
  }

  if (choice) {
    return (
      <AuthShell>
        <OfficeChoice choice={choice} onEntered={enter} onBack={(message) => { setChoice(null); setReturned(true); setError(message ?? '') }} />
      </AuthShell>
    )
  }

  return (
    <AuthShell>
      <h2 className="text-2xl font-semibold text-foreground mb-1">Bem-vindo</h2>
      <p className="text-muted-foreground text-sm mb-8">Entre com suas credenciais para acessar</p>

      {successMessage && (
        <div className="mb-4 rounded-md bg-success-bg border border-success-text/30 px-4 py-3 text-sm text-success-text">
          {successMessage}
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="email">E-mail</Label>
          <Input
            id="email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="seu@email.com"
            required
          />
        </div>
        <div className="space-y-1.5">
          <div className="flex items-baseline justify-between gap-3">
            <Label htmlFor="password">Senha</Label>
            <Link to="/esqueci-senha" className="text-xs font-medium text-accent hover:underline">Esqueci minha senha</Link>
          </div>
          <PasswordField
            id="password"
            autoFocus={returned}
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••••"
            required
          />
        </div>
        {error && <p role="alert" className="text-sm text-danger-text">{error}</p>}
        <Button
          type="submit"
          disabled={loading}
          className="w-full bg-accent hover:bg-accent-hover text-accent-foreground"
        >
          {loading ? 'Entrando...' : 'Entrar'}
        </Button>
      </form>
    </AuthShell>
  )
}
