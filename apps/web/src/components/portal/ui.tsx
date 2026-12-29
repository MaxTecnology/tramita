import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Archive, ArrowLeft, ChevronRight } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useReadOnly } from '@/components/shared/read-only'
import { dayAndMonthUTC } from '@/lib/dates'

export const portalField = 'h-11 w-full rounded-md border border-border bg-surface px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

// Every portal page: title, one line about it, and what can be done. The space on the right belongs to
// the bell, which the layout keeps in the same place on all of them.
export function PortalPage({ title, subtitle, back, actions, band = false, children }: {
  title: string
  subtitle?: ReactNode
  back?: { to: string; label: string }
  actions?: ReactNode
  // Início on the phone: the title continues the navigation band
  band?: boolean
  children: ReactNode
}) {
  const readOnly = useReadOnly()
  return (
    <div className={cn('flex min-h-full flex-col gap-4 px-4 pb-6 md:gap-5 md:px-8 md:pb-8 md:pt-6', band ? 'pt-0' : 'pt-4')}>
      <header className={cn('flex flex-wrap items-start justify-between gap-3 md:pr-16', band && '-mx-4 rounded-b-[26px] bg-band px-5 pb-5 pt-2 text-white md:mx-0 md:rounded-none md:bg-transparent md:p-0 md:pr-16 md:text-foreground')}>
        <div className="min-w-0">
          {back && (
            <Link to={back.to} className="mb-1 inline-flex min-h-8 items-center gap-1.5 text-sm font-bold text-accent hover:underline">
              <ArrowLeft size={16} aria-hidden /> {back.label}
            </Link>
          )}
          <h1 className="break-words text-2xl font-bold leading-8 tracking-tight md:text-[28px] md:leading-9">{title}</h1>
          {subtitle && <p className={cn('mt-0.5 text-sm md:text-[15px]', band ? 'text-band-muted md:text-muted-foreground' : 'text-muted-foreground')}>{subtitle}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </header>
      {readOnly && (
        <p className="flex items-start gap-2.5 rounded-xl bg-neutral-bg px-4 py-3 text-sm text-neutral-text">
          <Archive size={20} aria-hidden className="shrink-0" />
          <span>O escritório encerrou o atendimento desta empresa. Você pode consultar o histórico, mas não enviar nem mudar nada.</span>
        </p>
      )}
      {children}
    </div>
  )
}

export function Panel({ title, action, className, children }: { title?: string; action?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <section className={cn('rounded-lg bg-surface p-4 md:p-5', className)}>
      {(title || action) && (
        <div className="mb-2 flex items-center justify-between gap-3">
          {title && <h2 className="text-[17px] font-bold text-foreground">{title}</h2>}
          {action}
        </div>
      )}
      {children}
    </section>
  )
}

export type Tone = 'danger' | 'info' | 'warning' | 'success' | 'neutral'
const TONE: Record<Tone, string> = {
  danger: 'bg-danger-bg text-danger-text',
  info: 'bg-info-bg text-info-text',
  warning: 'bg-warning-bg text-warning-text',
  success: 'bg-success-bg text-success-text',
  neutral: 'bg-neutral-bg text-neutral-text',
}

export function Tag({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className={cn('inline-block whitespace-nowrap rounded-lg px-2.5 py-1 text-[13px] font-bold leading-4', TONE[tone])}>{children}</span>
}

// Calendar leaf with the due day; an icon takes its place when there is no date
export function Leaf({ date, tone, icon }: { date: string | null; tone: Tone; icon: ReactNode }) {
  const d = date ? dayAndMonthUTC(date) : null
  return (
    <span aria-hidden className={cn('flex h-[52px] w-[50px] shrink-0 flex-col items-center justify-center rounded-xl', TONE[tone])}>
      {d ? <><span className="text-xl font-bold leading-[22px]">{d.day}</span><span className="text-xs font-medium leading-[14px]">{d.month}</span></> : icon}
    </span>
  )
}

export function Row({ to, state, lead, title, detail, detailTone, right, current }: {
  to: string
  state?: unknown
  lead?: ReactNode
  title: ReactNode
  detail?: ReactNode
  detailTone?: 'danger'
  right?: ReactNode
  current?: boolean
}) {
  return (
    <Link
      to={to}
      state={state}
      aria-current={current ? 'true' : undefined}
      className={cn('-mx-2 flex min-h-[52px] items-center gap-3.5 rounded-xl px-2 py-3 hover:bg-neutral-bg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent', current && 'bg-info-bg')}
    >
      {lead}
      <span className="min-w-0 flex-1">
        <span className="block break-words text-[15px] font-bold leading-5 text-foreground md:text-base">{title}</span>
        {detail && <span className={cn('mt-0.5 block text-sm leading-[19px]', detailTone === 'danger' ? 'text-danger-text' : 'text-muted-foreground')}>{detail}</span>}
      </span>
      {right ?? <ChevronRight size={18} aria-hidden className="shrink-0 text-muted-foreground" />}
    </Link>
  )
}

export function CountBadge({ children }: { children: ReactNode }) {
  return <span aria-hidden className="flex h-[22px] min-w-[22px] items-center justify-center rounded-full bg-count px-1.5 text-xs font-bold text-[#0B1F3F]">{children}</span>
}

export function Avatar({ name }: { name: string }) {
  const initials = name.split(' ').filter(Boolean).slice(0, 2).map((n) => n[0]).join('').toUpperCase()
  return <span aria-hidden className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-info-bg text-sm font-bold text-info-text">{initials}</span>
}

export function ProgressBar({ value }: { value: number }) {
  return (
    <div className="flex items-center gap-2.5">
      <div role="progressbar" aria-label="Andamento" aria-valuenow={value} aria-valuemin={0} aria-valuemax={100} className="h-2 flex-1 overflow-hidden rounded-full bg-info-bg">
        <div className="h-full rounded-full bg-button transition-all" style={{ width: `${value}%` }} />
      </div>
      <span className="text-[13px] font-bold text-foreground">{value}%</span>
    </div>
  )
}

export function Empty({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-lg bg-surface px-4 py-14 text-center text-muted-foreground">
      <span aria-hidden className="mb-3 opacity-50">{icon}</span>
      <p className="text-[15px] font-bold text-foreground">{title}</p>
      {children && <p className="mt-1 text-sm">{children}</p>}
    </div>
  )
}

// The office the client talks to: its logo, or the name when there is none (or it does not open).
// Always on white: logos are made for paper.
export function OfficeMark({ name, logoUrl, className }: { name: string | null | undefined; logoUrl?: string | null; className?: string }) {
  const [broken, setBroken] = useState<string | null>(null)
  const label = name || 'Seu escritório'
  return (
    <span className={cn('inline-flex min-h-11 max-w-full items-center rounded-[10px] bg-white px-3 py-1.5 text-sm font-bold leading-5 text-[#0B1F3F]', className)}>
      {logoUrl && broken !== logoUrl
        ? <img src={logoUrl} alt={label} onError={() => setBroken(logoUrl)} className="h-8 w-auto max-w-[180px] object-contain" />
        : <span className="line-clamp-2 break-words">{label}</span>}
    </span>
  )
}
