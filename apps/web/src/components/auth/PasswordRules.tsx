import { Check } from 'lucide-react'
import { passwordChecks, passwordTooLong } from '@/lib/password-policy'
import { cn } from '@/lib/utils'

const STRENGTH = ['Comece a digitar', 'Falta pouco', 'Falta pouco', 'Quase lá', 'Senha pronta']

// The rules of the password, each one lighting up as it is met, with a bar that fills as they do
export function PasswordRules({ password, id }: { password: string; id?: string }) {
  const checks = passwordChecks(password)
  const met = checks.filter((c) => c.met).length
  const done = met === checks.length

  return (
    <div id={id} className="rounded-lg border border-border bg-background/60 p-3.5">
      <div className="flex items-center justify-between gap-3">
        <div className="flex flex-1 gap-1" aria-hidden>
          {checks.map((c, i) => (
            <span
              key={c.key}
              className={cn(
                'h-1.5 flex-1 rounded-full transition-colors duration-300 motion-reduce:transition-none',
                i < met ? (done ? 'bg-success-text' : 'bg-accent') : 'bg-neutral-bg',
              )}
            />
          ))}
        </div>
        <span className={cn('text-xs font-medium tabular-nums', done ? 'text-success-text' : 'text-muted-foreground')}>
          {password ? STRENGTH[met] : STRENGTH[0]}
        </span>
      </div>

      {/* Said once per change, not per keystroke detail: how many rules are met */}
      <p className="sr-only" aria-live="polite">{password ? (done ? 'A senha cumpre todas as regras.' : `${met} de ${checks.length} regras cumpridas.`) : ''}</p>
      <ul aria-label="O que a senha precisa ter" className="mt-3 space-y-2">
        {checks.map((c) => (
          <li key={c.key} data-met={c.met} className="flex items-center gap-2.5 text-sm">
            <span
              aria-hidden
              className={cn(
                'flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-all duration-200 motion-reduce:transition-none',
                c.met ? 'scale-100 border-success-text bg-success-text text-surface' : 'scale-90 border-muted-foreground/40 text-transparent',
              )}
            >
              <Check className="h-3 w-3" strokeWidth={3} />
            </span>
            <span className={cn('flex-1', c.met ? 'text-foreground' : 'text-muted-foreground')}>
              {c.label}
              <span className="sr-only">{c.met ? ' — ok' : ' — falta'}</span>
            </span>
            {c.progress && (
              <span className={cn('text-xs tabular-nums', c.met ? 'text-success-text' : 'text-muted-foreground')}>{c.progress}</span>
            )}
          </li>
        ))}
      </ul>
      {passwordTooLong(password) && <p className="mt-2 text-xs text-danger-text">Senha muito longa (máximo 72 caracteres).</p>}
    </div>
  )
}
