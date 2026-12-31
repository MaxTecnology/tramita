import { useState, useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'
import { OSIndicators } from '@/components/shared/StageTimesPanel'
import { useAuth } from '@/hooks/useAuth'
import { useMyScope } from '@/hooks/useMyScope'
import { FailedGenerationsAlert } from '@/components/FailedGenerationsAlert'
import { UnpaidGuidesCard } from '@/components/UnpaidGuidesCard'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { Protocol, ProtocolSummary } from '@/types'
import { formatDateOnlyUTC } from '@/lib/dates'
import { LoadError, LoadNotice } from '@/components/ui/load-error'

interface Metrics {
  kpis: {
    activeBoards: number
    overdueBoards: number
    completedTasksThisMonth: number
    urgentOpenTasks: number
  }
  tasksByStatus: {
    OPEN: number
    BLOCKED: number
    DONE: number
    DISREGARDED: number
  }
  atRisk: Array<{
    boardId: string
    boardTitle: string
    clientName: string
    mostUrgentDueDate: string | null
    daysOverdue: number
  }>
}

const STATUS_LABELS: Record<string, string> = {
  OPEN: 'Aberto',
  BLOCKED: 'Com Impedimento',
  DONE: 'Concluído',
  DISREGARDED: 'Desconsiderado',
}

const STATUS_COLORS: Record<string, string> = {
  OPEN: 'bg-accent',
  BLOCKED: 'bg-danger-text',
  DONE: 'bg-success-text',
  DISREGARDED: 'bg-neutral-text',
}

function formatDaysOverdue(daysOverdue: number, dueDate: string | null): string {
  if (!dueDate) return ''
  if (daysOverdue > 0) return `Vencido há ${daysOverdue}d`
  if (daysOverdue === 0) return 'Vence hoje'
  return `Vence em ${Math.abs(daysOverdue)}d`
}

function OverviewContent({ data }: { data: Metrics }) {
  const { kpis, tasksByStatus, atRisk } = data
  const maxTaskCount = Math.max(...Object.values(tasksByStatus), 1)

  const kpiCards = [
    { label: 'Processos ativos', value: kpis.activeBoards, color: 'border-accent', textColor: 'text-accent' },
    { label: 'Atrasados', value: kpis.overdueBoards, color: 'border-warning-text', textColor: 'text-warning-text' },
    { label: 'Concluídos no mês', value: kpis.completedTasksThisMonth, color: 'border-success-text', textColor: 'text-success-text' },
    { label: 'Tarefas urgentes abertas', value: kpis.urgentOpenTasks, color: 'border-danger-text', textColor: 'text-danger-text' },
  ]

  return (
    <div className="space-y-4 md:space-y-6 pt-4">
      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {kpiCards.map((card) => (
          <div key={card.label} className={cn('bg-surface rounded-lg border-l-4 p-4 shadow-sm', card.color)}>
            <p className="text-sm text-muted-foreground">{card.label}</p>
            <p className={cn('text-3xl font-bold mt-1', card.textColor)}>{card.value}</p>
          </div>
        ))}
      </div>

      <UnpaidGuidesCard />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Gráfico de barras — tarefas por status */}
        <div className="lg:col-span-2 bg-surface rounded-lg shadow-sm p-5">
          <h2 className="text-sm font-semibold text-foreground mb-4">Tarefas por status</h2>
          <div className="flex items-end gap-2 md:gap-6 h-40">
            {Object.entries(tasksByStatus).map(([status, count]) => (
              <div key={status} className="flex-1 flex flex-col items-center gap-2">
                <span className="text-sm font-semibold text-foreground">{count}</span>
                <div className="w-full flex items-end" style={{ height: '100px' }}>
                  <div
                    className={cn('w-full rounded-t-md transition-all', STATUS_COLORS[status])}
                    style={{ height: `${Math.max((count / maxTaskCount) * 100, count > 0 ? 8 : 0)}%` }}
                  />
                </div>
                <span className="text-xs text-muted-foreground">{STATUS_LABELS[status]}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Painel em risco */}
        <div className="bg-surface rounded-lg shadow-sm p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-sm font-semibold text-foreground">Em risco</h2>
            <Link to="/app/processes" className="text-xs text-accent hover:underline">
              Ver todos
            </Link>
          </div>

          {atRisk.length === 0 ? (
            <p className="text-sm text-muted-foreground text-center py-6">Nenhum processo em risco.</p>
          ) : (
            <div className="space-y-2 overflow-y-auto max-h-72">
              {atRisk.map((item) => {
                const isOverdue = item.daysOverdue > 0
                return (
                  <Link
                    key={item.boardId}
                    to={`/app/board/${item.boardId}`}
                    className={cn(
                      'block rounded-md p-3 border-l-2 hover:bg-neutral-bg transition-colors',
                      isOverdue ? 'border-danger-text bg-danger-bg' : 'border-warning-text bg-warning-bg',
                    )}
                  >
                    <p className="text-sm font-medium text-foreground truncate">{item.boardTitle}</p>
                    <p className="text-xs text-muted-foreground truncate">{item.clientName}</p>
                    <p className={cn('text-xs font-medium mt-0.5', isOverdue ? 'text-danger-text' : 'text-warning-text')}>
                      {formatDaysOverdue(item.daysOverdue, item.mostUrgentDueDate)}
                    </p>
                  </Link>
                )
              })}
            </div>
          )}

          <Link
            to="/app/processes"
            className="mt-3 block text-center text-xs text-accent hover:underline"
          >
            Ver todos os processos →
          </Link>
        </div>
      </div>
    </div>
  )
}

interface OnTimeBucket {
  onTime: number
  late: number
  applicable: number
}

interface MetricsBreakdown {
  volume: { os: number; recurring: number }
  onTimeRate: { target: OnTimeBucket; due: OnTimeBucket }
  avgCompletionDays: { os: number | null; recurring: number | null }
  lateClosureCount: number
  currentLoad: { os: number; recurring: number }
  blocked: { taskCount: number; totalDays: number }
}

interface PersonMetrics extends MetricsBreakdown { userId: string; userName: string }
interface DepartmentMetrics extends MetricsBreakdown { departmentId: string; departmentName: string }

interface ProductivityMetrics {
  period: { from: string; to: string }
  byPerson: PersonMetrics[]
  byDepartment: DepartmentMetrics[]
}

type Preset = '7d' | '30d' | '90d' | 'month' | 'custom'

// new Date('YYYY-MM-DD') é interpretado como meia-noite UTC pelo motor JS — num fuso negativo
// (Brasil), "até 08/10" vira um corte horas ANTES da meia-noite local de 08/10, excluindo
// qualquer coisa concluída naquele dia. Monta a partir dos componentes Y/M/D em hora local em
// vez de deixar o parser de string decidir o fuso.
function parseLocalDateInput(value: string, endOfDay: boolean): Date {
  const [y, m, d] = value.split('-').map(Number)
  return endOfDay ? new Date(y, m - 1, d, 23, 59, 59, 999) : new Date(y, m - 1, d, 0, 0, 0, 0)
}

function presetToRange(preset: Preset, customFrom?: string, customTo?: string): { from: Date; to: Date } {
  const now = new Date()
  if (preset === 'custom') {
    return {
      from: customFrom ? parseLocalDateInput(customFrom, false) : new Date(now.getFullYear(), now.getMonth(), 1),
      to: customTo ? parseLocalDateInput(customTo, true) : now,
    }
  }
  if (preset === 'month') return { from: new Date(now.getFullYear(), now.getMonth(), 1), to: now }
  const days = preset === '7d' ? 7 : preset === '30d' ? 30 : 90
  const from = new Date(now.getTime() - days * 24 * 60 * 60 * 1000)
  return { from, to: now }
}

function formatRate(bucket: OnTimeBucket): string {
  if (bucket.applicable === 0) return 'N/A'
  return `${Math.round((bucket.onTime / bucket.applicable) * 100)}%`
}

function formatDays(days: number | null): string {
  return days === null ? '—' : days.toFixed(1)
}

function ProductivityTable({ metrics, viewBy }: { metrics: ProductivityMetrics; viewBy: 'person' | 'department' }) {
  const rows = viewBy === 'person' ? metrics.byPerson : metrics.byDepartment
  // Soma sobre a dimensão exibida (rows), não sempre byPerson — senão o total diverge da soma
  // visível quando a visão está em "por departamento" (e tarefas sem responsável nunca entrariam
  // no total se ele ficasse travado em byPerson).
  const lateClosureTotal = rows.reduce((sum, r) => sum + r.lateClosureCount, 0)

  return (
    <div className="space-y-3">
      <div className="bg-surface rounded-lg shadow-sm overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-xs text-muted-foreground uppercase">
              <th className="text-left py-2 px-3">{viewBy === 'person' ? 'Pessoa' : 'Departamento'}</th>
              <th className="px-3" title="OS: avulsas e de processos · Rec.: recorrentes">Volume (OS | Rec.)</th>
              <th className="px-3">% Meta</th>
              <th className="px-3">% Vencimento</th>
              <th className="px-3">Tempo médio (dias)</th>
              <th className="px-3" title="OS: avulsas e de processos · Rec.: recorrentes">Carga atual (OS | Rec.)</th>
              <th className="px-3">Impedimento</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr><td colSpan={7} className="text-center py-6 text-muted-foreground">Nenhum dado no período selecionado</td></tr>
            ) : rows.map((row) => {
              const key = viewBy === 'person' ? (row as PersonMetrics).userId : (row as DepartmentMetrics).departmentId
              const label = viewBy === 'person' ? (row as PersonMetrics).userName : (row as DepartmentMetrics).departmentName
              return (
                <tr key={key} className="border-t border-border">
                  <td className="py-2 px-3">{label}</td>
                  <td className="text-center px-3">{row.volume.os} | {row.volume.recurring}</td>
                  <td className="text-center px-3">{formatRate(row.onTimeRate.target)}</td>
                  <td className="text-center px-3">{formatRate(row.onTimeRate.due)}</td>
                  <td className="text-center px-3">{formatDays(row.avgCompletionDays.os)} | {formatDays(row.avgCompletionDays.recurring)}</td>
                  <td className="text-center px-3">{row.currentLoad.os} | {row.currentLoad.recurring}</td>
                  <td className="text-center px-3">{row.blocked.taskCount} ({row.blocked.totalDays.toFixed(1)}d)</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      <p className="text-sm text-muted-foreground">
        {lateClosureTotal} tarefa(s) com indício de fechamento tardio no período.
      </p>
    </div>
  )
}

function ProductivityTab() {
  const { user } = useAuth()
  const isManagerOrAdmin = ['ORG_ADMIN', 'ORG_MANAGER'].includes(user?.role ?? '')

  const [preset, setPreset] = useState<Preset>('30d')
  const [customFrom, setCustomFrom] = useState('')
  const [customTo, setCustomTo] = useState('')
  const [departmentId, setDepartmentId] = useState('')
  const [userId, setUserId] = useState('')
  const [boardType, setBoardType] = useState<'' | 'PROCESS' | 'RECURRING_SYSTEM' | 'SERVICE_SYSTEM'>('')
  const [viewBy, setViewBy] = useState<'person' | 'department'>('person')

  // `now` só pode ser recalculado quando o preset/intervalo muda — presetToRange chama `new
  // Date()` internamente, e se isso rodasse a cada render, `from`/`to` seriam objetos novos toda
  // vez, a queryKey abaixo nunca ficaria estável, e o React Query entraria num loop de refetch
  // infinito (foi exatamente o que aconteceu até essa correção: bateu no rate limit do backend).
  const { from, to } = useMemo(
    () => presetToRange(preset, customFrom, customTo),
    [preset, customFrom, customTo],
  )

  const departmentsQuery = useQuery<{ id: string; name: string }[]>({
    queryKey: ['departments'],
    queryFn: () => api.get('/departments').then((r) => r.data),
    enabled: isManagerOrAdmin,
  })
  // A manager only gets the numbers of their own departments (the API enforces it)
  const me = useMyScope()
  const departments = (departmentsQuery.data ?? []).filter((d) => me?.role !== 'ORG_MANAGER' || me.departments.some((mine) => mine.id === d.id))

  const teamMembersQuery = useQuery<{ id: string; name: string }[]>({
    queryKey: ['dashboard-team-members'],
    queryFn: () => api.get('/dashboard/team-members').then((r) => r.data),
    enabled: isManagerOrAdmin,
  })
  const { data: teamMembers = [] } = teamMembersQuery

  const metricsQuery = useQuery<ProductivityMetrics>({
    queryKey: ['productivity-metrics', from.toISOString(), to.toISOString(), departmentId, userId, boardType],
    queryFn: () => api.get('/dashboard/productivity', {
      params: {
        from: from.toISOString(), to: to.toISOString(),
        ...(departmentId ? { departmentId } : {}),
        ...(userId ? { userId } : {}),
        ...(boardType ? { boardType } : {}),
      },
    }).then((r) => r.data),
  })
  const { data: metrics, isLoading } = metricsQuery

  const PRESET_LABEL: Record<Preset, string> = {
    '7d': '7 dias', '30d': '30 dias', '90d': '90 dias', month: 'Mês atual', custom: 'Personalizado',
  }

  return (
    <div className="space-y-4 pt-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex rounded-lg border border-border overflow-hidden">
          {(['7d', '30d', '90d', 'month', 'custom'] as const).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setPreset(p)}
              className={cn(
                'px-3 py-2 text-sm font-medium transition-colors',
                preset === p ? 'bg-accent text-accent-foreground' : 'bg-surface text-muted-foreground hover:bg-neutral-bg',
              )}
            >
              {PRESET_LABEL[p]}
            </button>
          ))}
        </div>

        {preset === 'custom' && (
          <>
            <div className="space-y-1">
              <Label htmlFor="pm-from">De</Label>
              <Input id="pm-from" type="date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="pm-to">Até</Label>
              <Input id="pm-to" type="date" value={customTo} onChange={(e) => setCustomTo(e.target.value)} />
            </div>
          </>
        )}

        {isManagerOrAdmin && (
          <div className="space-y-1">
            <Label htmlFor="pm-department">Departamento</Label>
            <select
              id="pm-department"
              value={departmentId}
              onChange={(e) => setDepartmentId(e.target.value)}
              className="flex h-9 rounded-lg border border-border bg-surface px-3 text-sm text-foreground shadow-sm focus:outline-none focus:ring-2 focus:ring-accent"
            >
              <option value="">Todos</option>
              {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </div>
        )}

        {isManagerOrAdmin && (
          <div className="space-y-1">
            <Label htmlFor="pm-person">Pessoa</Label>
            <select
              id="pm-person"
              value={userId}
              onChange={(e) => setUserId(e.target.value)}
              className="flex h-9 rounded-lg border border-border bg-surface px-3 text-sm text-foreground shadow-sm focus:outline-none focus:ring-2 focus:ring-accent"
            >
              <option value="">Todos</option>
              {teamMembers.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </div>
        )}

        <div className="space-y-1">
          <Label htmlFor="pm-boardtype">Tipo</Label>
          <select
            id="pm-boardtype"
            value={boardType}
            onChange={(e) => setBoardType(e.target.value as typeof boardType)}
            className="flex h-9 rounded-lg border border-border bg-surface px-3 text-sm text-foreground shadow-sm focus:outline-none focus:ring-2 focus:ring-accent"
          >
            <option value="">Todos os tipos</option>
            <option value="PROCESS">Só processos</option>
            <option value="SERVICE_SYSTEM">Só OS avulsas</option>
            <option value="RECURRING_SYSTEM">Só recorrentes</option>
          </select>
        </div>

        {isManagerOrAdmin && (
          <div className="flex rounded-lg border border-border overflow-hidden">
            {(['person', 'department'] as const).map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => setViewBy(v)}
                className={cn(
                  'px-3 py-2 text-sm font-medium transition-colors',
                  viewBy === v ? 'bg-accent text-accent-foreground' : 'bg-surface text-muted-foreground hover:bg-neutral-bg',
                )}
              >
                {v === 'person' ? 'Por pessoa' : 'Por departamento'}
              </button>
            ))}
          </div>
        )}
      </div>

      <LoadNotice queries={[['os departamentos', departmentsQuery], ['a equipe', teamMembersQuery]]} />

      {metricsQuery.isLoadingError ? (
        <LoadError what="a produtividade" query={metricsQuery} />
      ) : isLoading || !metrics ? (
        <p className="text-muted-foreground">Carregando produtividade...</p>
      ) : (
        <ProductivityTable metrics={metrics} viewBy={isManagerOrAdmin ? viewBy : 'person'} />
      )}

      {/* OS and processes in the same period: delays by reason, office × client time per model */}
      <OSIndicators from={from.toISOString().slice(0, 10)} to={to.toISOString().slice(0, 10)} />
    </div>
  )
}

const PROTOCOL_STATUS_LABEL: Record<Protocol['status'], string> = {
  SENT: 'Enviados',
  VIEWED: 'Visualizados',
  DOWNLOADED: 'Baixados',
  EXPIRED: 'Vencidos',
}

function ProtocolsTab() {
  const [statusFilter, setStatusFilter] = useState<Protocol['status'] | ''>('')

  const summaryQuery = useQuery<ProtocolSummary>({
    queryKey: ['protocols-summary'],
    queryFn: () => api.get('/protocols/summary').then((r) => r.data),
  })
  const { data: summary } = summaryQuery

  const protocolsQuery = useQuery<Protocol[]>({
    queryKey: ['protocols', statusFilter],
    queryFn: () => api.get('/protocols', { params: { status: statusFilter || undefined } }).then((r) => r.data),
  })
  const { data: protocols = [] } = protocolsQuery

  const sorted = useMemo(() => {
    return [...protocols].sort((a, b) => {
      if (!a.dueDate) return 1
      if (!b.dueDate) return -1
      return new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime()
    })
  }, [protocols])

  return (
    <div className="space-y-4">
      <LoadNotice queries={[['os totais de protocolos', summaryQuery]]} />
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {(['SENT', 'VIEWED', 'DOWNLOADED', 'EXPIRED'] as const).map((status) => (
          <button
            key={status}
            type="button"
            onClick={() => setStatusFilter(statusFilter === status ? '' : status)}
            className={cn(
              'rounded-xl border p-4 text-left transition-colors',
              statusFilter === status ? 'border-accent bg-accent/5' : 'border-border bg-surface',
            )}
          >
            <p className="text-2xl font-bold text-foreground">{summary ? summary[status] ?? 0 : '—'}</p>
            <p className="text-xs text-muted-foreground mt-1">{PROTOCOL_STATUS_LABEL[status]}</p>
          </button>
        ))}
      </div>

      <div className="bg-surface rounded-xl border border-border shadow-sm overflow-hidden">
        {protocolsQuery.isLoadingError ? (
          <LoadError what="os protocolos" query={protocolsQuery} />
        ) : protocolsQuery.isLoading ? (
          <p className="py-12 text-center text-sm text-muted-foreground">Carregando...</p>
        ) : sorted.length === 0 ? (
          <p className="text-sm text-muted-foreground text-center py-12">Nenhum protocolo encontrado.</p>
        ) : (
          sorted.map((p) => (
            <Link
              key={p.id}
              to={p.link ?? `/app/board/${p.boardId}`}
              className="flex items-center justify-between gap-3 px-5 py-3 border-b border-border last:border-0 hover:bg-neutral-bg transition-colors"
            >
              <div className="min-w-0">
                <p className="text-sm text-foreground truncate">{p.number} — {p.title}</p>
                <p className="text-xs text-muted-foreground">{p.client?.name}</p>
              </div>
              <div className="text-right flex-shrink-0">
                {p.dueDate && (
                  <p className="text-xs text-muted-foreground">
                    vence {formatDateOnlyUTC(p.dueDate)}
                  </p>
                )}
                <span className={cn(
                  'text-xs px-2 py-0.5 rounded-full',
                  p.status === 'EXPIRED' ? 'bg-danger-bg text-danger-text' : 'bg-neutral-bg text-muted-foreground',
                )}>
                  {PROTOCOL_STATUS_LABEL[p.status]}
                </span>
              </div>
            </Link>
          ))
        )}
      </div>
    </div>
  )
}

export default function DashboardMetrics() {
  const [tab, setTab] = useState<'overview' | 'productivity' | 'protocols'>('overview')
  const dataQuery = useQuery<Metrics>({
    queryKey: ['dashboard-metrics'],
    queryFn: () => api.get('/dashboard/metrics').then((r) => r.data),
    refetchInterval: 60_000,
  })
  const { data, isLoading } = dataQuery

  return (
    <div className="p-4 md:p-6 space-y-4 md:space-y-6">
      <div>
        <h1 className="text-lg md:text-xl font-bold text-foreground">Dashboard</h1>
        <p className="mt-0.5 text-sm text-muted-foreground">Como está o trabalho do escritório: processos, prazos e o que a equipe entregou.</p>
      </div>

      <FailedGenerationsAlert />

      <div className="flex border-b border-border">
        {(['overview', 'productivity', 'protocols'] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            className={cn(
              'px-4 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors',
              tab === t ? 'border-accent text-accent' : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
          >
            {t === 'overview' ? 'Visão geral' : t === 'productivity' ? 'Produtividade' : 'Protocolos'}
          </button>
        ))}
      </div>

      {tab === 'overview' && (
        dataQuery.isLoadingError ? (
          <LoadError what="as métricas" query={dataQuery} />
        ) : isLoading || !data ? (
          <div className="p-8 text-muted-foreground">Carregando métricas...</div>
        ) : (
          <OverviewContent data={data} />
        )
      )}

      {tab === 'productivity' && <ProductivityTab />}

      {tab === 'protocols' && <ProtocolsTab />}
    </div>
  )
}
