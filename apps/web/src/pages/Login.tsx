import { isAxiosError } from 'axios'
import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useLocation } from 'react-router-dom'
import { api } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { homeForRole } from '@/lib/homeForRole'
import { AuthShell } from '@/components/auth/AuthShell'
import { PasswordField } from '@/components/auth/PasswordField'
import { saveSession } from '@/lib/session'

export default function Login() {
  const navigate = useNavigate()
  const location = useLocation()
  const successMessage = (location.state as { message?: string } | null)?.message
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setError('')
    setLoading(true)
    try {
      const { data } = await api.post('/auth/login', { email, password })
      saveSession(data)
      navigate(homeForRole(data.user.role))
    } catch (err) {
      // Too many wrong tries: the account waits; saying so avoids sending the right password again
      setError(isAxiosError(err) && err.response?.status === 429
        ? (err.response.data as { message?: string } | undefined)?.message ?? 'Muitas tentativas. Tente de novo em alguns minutos.'
        : 'E-mail ou senha inválidos')
    } finally {
      setLoading(false)
    }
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
