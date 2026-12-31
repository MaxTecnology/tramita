import { useState, useMemo } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { notificationLogReason } from './notificationLogReason'
import { cn, mensagemDeErro } from '@/lib/utils'
import { toast } from 'sonner'
import { FileSearch, Search, Send, Upload, Volume2, Trash2 } from 'lucide-react'
import { WhatsAppTestRow } from '@/components/settings/WhatsAppTestRow'
import { PageHeader, SETTINGS_BACK } from '@/components/ui/page-header'
import { LoadError } from '@/components/ui/load-error'

interface Config {
  whatsappEnabled?: boolean
  emailEnabled?: boolean
  taskCreated?: boolean
  taskMoved?: boolean
  taskCompleted?: boolean
  commentAdded?: boolean
  taskBlocked?: boolean
  requestCreated?: boolean
  requestApproved?: boolean
  requestRejected?: boolean
  requestNeedsInfo?: boolean
  requestCommentAdded?: boolean
  requestCancelled?: boolean
  protocolCreated?: boolean
  taskAssumed?: boolean
  dueReminder?: boolean
  approvalRequested?: boolean
  approvalChangesRequested?: boolean
  protocolWarningDays?: number
  recurringGenerationFailed?: boolean
  documentRejected?: boolean
  slaTargetWarningDays?: number
  slaDueCriticalDays?: number
  slaDigestEnabled?: boolean
  lateClosureThresholdDays?: number
  customSlaSoundLabel?: string | null
  maximizebotToken?: string | null // write-only: sent on save, never returned by API; null removes the saved one
  maximizebotTokenPreview?: string | null  // read-only: masked preview returned by API
}

interface NotificationLog {
  id: string
  event: string
  channel: string
  recipient: string
  status: 'SENT' | 'FAILED' | 'PENDING'
  error?: string | null
  createdAt: string
}

const EVENT_LABEL: Record<string, string> = {
  TASK_CREATED: 'Tarefa criada',
  RECURRING_TASKS_CREATED: 'Tarefas recorrentes criadas',
  RECURRING_TASKS_ADJUSTED: 'Tarefas recorrentes atualizadas',
  RECURRING_TASKS_COMPLETED: 'Tarefas recorrentes concluídas',
  TASK_MOVED: 'Tarefa movida',
  TASK_COMPLETED: 'Tarefa concluída',
  TASK_COMMENT_ADDED: 'Comentário adicionado',
  TASK_BLOCKED: 'Tarefa com impedimento',
  RECURRING_GENERATION_FAILED: 'Falha na geração de tarefa recorrente',
  DOCUMENT_REJECTED: 'Documento rejeitado',
  REQUEST_CREATED: 'Solicitação criada',
  REQUEST_APPROVED: 'Solicitação aprovada',
  REQUEST_REJECTED: 'Solicitação rejeitada',
  REQUEST_NEEDS_INFO: 'Solicitação precisa de mais informação',
  REQUEST_COMMENT_ADDED: 'Comentário em solicitação',
  REQUEST_CANCELLED: 'Solicitação cancelada (pós-aprovação)',
  PROTOCOL_CREATED: 'Protocolo criado',
  PROTOCOL_UPDATED: 'Protocolo atualizado',
  DUE_REMINDER: 'Lembrete de vencimento',
  SLA_DIGEST: 'Resumo diário de prazos',
  TASK_ASSUMED: 'Tarefa assumida por um colega',
  APPROVAL_REQUESTED: 'Pedido de aprovação ao cliente',
  APPROVAL_CHANGES_REQUESTED: 'Cliente pediu ajuste na aprovação',
}

const STATUS_LABEL: Record<string, string> = {
  SENT: 'Enviado',
  FAILED: 'Falhou',
  PENDING: 'Pendente',
}

const STATUS_BADGE: Record<string, string> = {
  SENT: 'bg-success-bg text-success-text',
  FAILED: 'bg-danger-bg text-danger-text',
  PENDING: 'bg-warning-bg text-warning-text',
}

const CHANNEL_LABEL: Record<string, string> = {
  WHATSAPP: 'WhatsApp',
  EMAIL: 'E-mail',
  PUSH: 'Aplicativo',
}

function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative inline-flex h-5 w-9 flex-shrink-0 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50',
        checked ? 'bg-accent' : 'bg-muted-foreground/40',
      )}
    >
      <span className={cn(
        'inline-block h-4 w-4 rounded-full bg-surface shadow-sm transition-transform',
        checked ? 'translate-x-4' : 'translate-x-0.5',
      )} />
    </button>
  )
}

function SwitchRow({ label, description, checked, onChange }: {
  label: string
  description?: string
  checked: boolean
  onChange: (v: boolean) => void
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div>
        <p className="text-sm font-medium text-foreground">{label}</p>
        {description && <p className="text-xs text-muted-foreground mt-0.5">{description}</p>}
      </div>
      <Switch checked={checked} onChange={onChange} label={label} />
    </div>
  )
}


function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="bg-surface rounded-xl border border-border shadow-sm overflow-hidden">
      <div className="px-5 py-3 border-b border-border bg-neutral-bg/60">
        <h2 className="text-sm font-semibold text-foreground">{title}</h2>
      </div>
      <div className="px-5 py-4 space-y-4">
        {children}
      </div>
    </div>
  )
}

const DAYS_KEYS = ['slaTargetWarningDays', 'slaDueCriticalDays', 'lateClosureThresholdDays', 'protocolWarningDays'] as const
type DaysKey = typeof DAYS_KEYS[number]
const REQUEST_TIMEOUT_MS = 30_000
const validDays = (value?: number) => value !== undefined && Number.isInteger(value) && value >= 0 && value <= 90

// Can be left empty while typing: an erased number must not turn into zero days
function DaysField({ id, label, value, error, onChange }: {
  id: string
  label: string
  value: number | undefined
  error: string | null
  onChange: (value: number | undefined) => void
}) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type="number"
        min={0}
        max={90}
        value={value ?? ''}
        aria-invalid={!!error}
        aria-describedby={error ? `${id}-error` : undefined}
        onChange={(e) => onChange(e.target.value === '' ? undefined : Number(e.target.value))}
      />
      {error && <p id={`${id}-error`} className="text-xs text-danger-text">{error}</p>}
    </div>
  )
}

export default function Notifications() {
  const queryClient = useQueryClient()
  const [tab, setTab] = useState<'config' | 'logs'>('config')
  // Only what was changed here and not saved yet, over the saved settings
  const [edits, setEdits] = useState<Config>({})
  const [showErrors, setShowErrors] = useState(false)
  // A save failed and the settings could not be read since: nobody knows what is saved
  const [unconfirmed, setUnconfirmed] = useState(false)
  const [logSearch, setLogSearch] = useState('')
  const [logStatus, setLogStatus] = useState<'' | 'SENT' | 'FAILED' | 'PENDING'>('')

  const configQuery = useQuery<Config>({
    queryKey: ['notifications-config'],
    // A save that failed waits for this reading with the form locked: it must end too
    queryFn: () => api.get('/notifications/config', { timeout: REQUEST_TIMEOUT_MS }).then((r) => r.data),
  })
  const { data: config } = configQuery

  const logsQuery = useQuery<NotificationLog[]>({
    queryKey: ['notifications-logs'],
    queryFn: () => api.get('/notifications/logs').then((r) => r.data),
  })
  const { data: logs = [] } = logsQuery

  const form: Config = { ...config, ...edits }
  // A choice put back to what is saved is no longer a change
  const edit = (change: Config) => setEdits((current) => {
    const next = { ...current, ...change }
    for (const key of Object.keys(change) as (keyof Config)[]) if (next[key] === config?.[key]) delete next[key]
    return next
  })
  const daysError = (key: DaysKey) => (showErrors && !validDays(form[key]) ? 'Use um número inteiro de 0 a 90.' : null)

  const saveMutation = useMutation({
    mutationFn: ({ maximizebotToken, ...rest }: Config) => {
      // Turned off and on again is not a change: sent, it could undo another admin's choice
      const changed = Object.fromEntries(Object.entries(rest).filter(([key, value]) => value !== config?.[key as keyof Config]))
      // The saved token is never shown, so an empty field means "keep it"; removing it is explicit (null)
      const token = maximizebotToken === null ? null : maximizebotToken?.trim() || undefined
      // The form is locked meanwhile: a save that never answers must end
      return api.patch<Config>('/notifications/config', { ...changed, maximizebotToken: token }, { timeout: REQUEST_TIMEOUT_MS }).then((r) => r.data)
    },
    onSuccess: async (updated) => {
      // A read started before the save would bring the old values back
      await queryClient.cancelQueries({ queryKey: ['notifications-config'] })
      toast.success('Configurações salvas')
      queryClient.setQueryData(['notifications-config'], updated)
      queryClient.invalidateQueries({ queryKey: ['notifications-config'] })
      // The form is locked while saving: there is nothing newer to keep
      setEdits({})
    },
    onError: async (err) => {
      toast.error(mensagemDeErro(err, 'Erro ao salvar configurações'))
      await readAgain()
    },
  })

  // It may have been saved and only the answer lost: locked until read again, and what is already saved is no
  // longer a change
  async function readAgain() {
    await queryClient.invalidateQueries({ queryKey: ['notifications-config'] })
    const read = queryClient.getQueryState<Config>(['notifications-config'])
    // Still invalidated: the reading did not happen (it waits for the network), and what is here is the old one
    if (read?.status !== 'success' || read.isInvalidated) return setUnconfirmed(true)
    const now = read.data
    setEdits((current) => Object.fromEntries(Object.entries(current).filter(([key, value]) =>
      key === 'maximizebotToken' ? value !== null || !!now?.maximizebotTokenPreview : value !== now?.[key as keyof Config])))
    setUnconfirmed(false)
  }

  function save() {
    const invalid = DAYS_KEYS.some((key) => key in edits && !validDays(edits[key]))
    setShowErrors(invalid)
    if (invalid) toast.error('Confira os dias dos alertas de SLA')
    else saveMutation.mutate(edits)
  }

  const [testEmailTo, setTestEmailTo] = useState('')
  const testEmailMutation = useMutation({
    mutationFn: (to: string) => api.post('/notifications/config/test-email', { to }),
    onSuccess: () => { toast.success('Email de teste enviado'); setTestEmailTo('') },
    onError: () => toast.error('Erro ao enviar email de teste'),
  })

  const uploadSoundMutation = useMutation({
    mutationFn: (file: File) => {
      const data = new FormData()
      // label precisa vir ANTES de file no FormData — o backend lê esse campo via
      // `file.fields.label` do fastify/multipart, que só captura campos que já chegaram no
      // stream antes do arquivo ser processado.
      data.append('label', file.name)
      data.append('file', file)
      return api.post('/notifications/config/sla-sound', data)
    },
    onSuccess: () => {
      toast.success('Som do escritório atualizado')
      // Três telas dependem do som da org: esta (notifications-config), o Perfil e o próprio
      // useSlaAlerts (sla-config/sla-custom-sound-url) — sem invalidar as três, ficam até 5min
      // (staleTime) mostrando o estado antigo.
      queryClient.invalidateQueries({ queryKey: ['notifications-config'] })
      queryClient.invalidateQueries({ queryKey: ['sla-config'] })
      queryClient.invalidateQueries({ queryKey: ['sla-custom-sound-url'] })
    },
    onError: () => toast.error('Erro ao enviar som — use MP3 ou WAV, até 500KB'),
  })

  const deleteSoundMutation = useMutation({
    mutationFn: () => api.delete('/notifications/config/sla-sound'),
    onSuccess: () => {
      toast.success('Som do escritório removido')
      queryClient.invalidateQueries({ queryKey: ['notifications-config'] })
      queryClient.invalidateQueries({ queryKey: ['sla-config'] })
      queryClient.invalidateQueries({ queryKey: ['sla-custom-sound-url'] })
    },
    onError: () => toast.error('Erro ao remover som'),
  })

  const filteredLogs = useMemo(() => {
    const q = logSearch.toLowerCase().trim()
    return logs.filter((l) => {
      if (logStatus && l.status !== logStatus) return false
      if (q) {
        const event = (EVENT_LABEL[l.event] ?? l.event).toLowerCase()
        return event.includes(q) || l.recipient.toLowerCase().includes(q)
      }
      return true
    })
  }, [logs, logSearch, logStatus])

  return (
    <div className="p-4 md:p-6 max-w-3xl">
      <PageHeader
        back={SETTINGS_BACK}
        title="Notificações"
        description="Quais avisos automáticos saem, por qual canal (WhatsApp e e-mail) e o histórico do que foi enviado. O texto de cada aviso fica em Mensagens."
      />

      {/* Abas */}
      <div className="flex border-b border-border mb-6">
        {(['config', 'logs'] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            className={cn(
              'px-4 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors',
              tab === t
                ? 'border-accent text-accent'
                : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
          >
            {t === 'config' ? 'Configurações' : 'Histórico de envios'}
          </button>
        ))}
      </div>

      {/* Aba: Configurações */}
      {/* Without the saved choices every switch would show off, as if nothing were sent */}
      {tab === 'config' && configQuery.isLoadingError && <LoadError what="as configurações" query={configQuery} />}
      {tab === 'config' && configQuery.isLoading && <p className="text-sm text-muted-foreground">Carregando...</p>}
      {tab === 'config' && config && unconfirmed && (
        <div role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-md bg-warning-bg px-3 py-2 text-sm text-warning-text">
          <span>Não foi possível confirmar o que ficou salvo. Leia as configurações de novo para continuar.</span>
          <Button type="button" variant="outline" size="sm" disabled={configQuery.isFetching} onClick={() => void readAgain()}>Tentar de novo</Button>
        </div>
      )}
      {tab === 'config' && config && (
        <fieldset disabled={saveMutation.isPending || unconfirmed} className="min-w-0 space-y-4">
          <Section title="Avisos de tarefas">
            <SwitchRow
              label="Tarefa criada"
              description="Notifica o cliente quando uma nova tarefa é aberta para ele. As recorrentes geradas juntas vão em uma mensagem só."
              checked={form.taskCreated ?? false}
              onChange={(v) => edit({ taskCreated: v })}
            />
            <SwitchRow
              label="Tarefa movida"
              description="Notifica quando uma tarefa muda de etapa"
              checked={form.taskMoved ?? false}
              onChange={(v) => edit({ taskMoved: v })}
            />
            <SwitchRow
              label="Tarefa concluída"
              description="Notifica quando uma tarefa é concluída, movendo de etapa, pela situação ou automaticamente"
              checked={form.taskCompleted ?? false}
              onChange={(v) => edit({ taskCompleted: v })}
            />
            <SwitchRow
              label="Comentário adicionado"
              description="Notifica quando alguém comenta em uma tarefa"
              checked={form.commentAdded ?? false}
              onChange={(v) => edit({ commentAdded: v })}
            />
            <SwitchRow
              label="Tarefa com impedimento"
              description="Notifica o cliente quando uma tarefa dele fica com impedimento ou ganha outro documento a enviar"
              checked={form.taskBlocked ?? false}
              onChange={(v) => edit({ taskBlocked: v })}
            />
            <SwitchRow
              label="Documento rejeitado"
              description="Notifica o cliente quando um documento enviado por ele é rejeitado"
              checked={form.documentRejected ?? false}
              onChange={(v) => edit({ documentRejected: v })}
            />
          </Section>

          <Section title="Avisos de solicitações">
            <SwitchRow
              label="Solicitação criada"
              description="Notifica a equipe interna quando um cliente abre uma solicitação"
              checked={form.requestCreated ?? false}
              onChange={(v) => edit({ requestCreated: v })}
            />
            <SwitchRow
              label="Solicitação aprovada"
              description="Notifica o cliente quando a solicitação dele é aprovada"
              checked={form.requestApproved ?? false}
              onChange={(v) => edit({ requestApproved: v })}
            />
            <SwitchRow
              label="Solicitação rejeitada"
              description="Notifica o cliente quando a solicitação dele não é aprovada"
              checked={form.requestRejected ?? false}
              onChange={(v) => edit({ requestRejected: v })}
            />
            <SwitchRow
              label="Precisa de mais informação"
              description="Notifica o cliente quando a equipe pede mais detalhes sobre a solicitação dele"
              checked={form.requestNeedsInfo ?? false}
              onChange={(v) => edit({ requestNeedsInfo: v })}
            />
            <SwitchRow
              label="Comentário em solicitação"
              description="Notifica quando alguém comenta em uma solicitação"
              checked={form.requestCommentAdded ?? false}
              onChange={(v) => edit({ requestCommentAdded: v })}
            />
            <SwitchRow
              label="Solicitação cancelada"
              description="Notifica o cliente quando uma solicitação já aprovada é cancelada pelo escritório"
              checked={form.requestCancelled ?? false}
              onChange={(v) => edit({ requestCancelled: v })}
            />
          </Section>

          <Section title="Avisos de aprovação do cliente">
            <SwitchRow
              label="Pedido de aprovação"
              description="Avisa o cliente quando o escritório pede a aprovação de um arquivo (ex.: prévia da folha)"
              checked={form.approvalRequested ?? false}
              onChange={(v) => edit({ approvalRequested: v })}
            />
            <SwitchRow
              label="Cliente pediu ajuste"
              description="Avisa o colaborador que pediu a aprovação quando o cliente pede um ajuste"
              checked={form.approvalChangesRequested ?? false}
              onChange={(v) => edit({ approvalChangesRequested: v })}
            />
          </Section>

          <Section title="Avisos de protocolos e vencimentos">
            <SwitchRow
              label="Protocolo criado ou atualizado"
              description="Notifica o cliente quando recebe um documento novo e quando o arquivo, o valor ou o vencimento muda"
              checked={form.protocolCreated ?? false}
              onChange={(v) => edit({ protocolCreated: v })}
            />
            <SwitchRow
              label="Lembrete na véspera do vencimento"
              description="Às 9h, um e-mail ao cliente com as guias não pagas e os documentos a enviar que vencem no dia seguinte. Não sai por WhatsApp"
              checked={form.dueReminder ?? false}
              onChange={(v) => edit({ dueReminder: v })}
            />
          </Section>

          <Section title="Avisos para a equipe">
            <SwitchRow
              label="Tarefa assumida por um colega"
              description="Avisa o colaborador quando um colega do departamento assume uma tarefa dele (cobertura de falta)"
              checked={form.taskAssumed ?? false}
              onChange={(v) => edit({ taskAssumed: v })}
            />
          </Section>

          <Section title="Avisos de tarefas recorrentes">
            <SwitchRow
              label="Falha na geração de tarefa recorrente"
              description="Notifica os administradores quando o sistema não consegue gerar uma tarefa recorrente automaticamente"
              checked={form.recurringGenerationFailed ?? false}
              onChange={(v) => edit({ recurringGenerationFailed: v })}
            />
          </Section>

          <Section title="Alertas de SLA">
            <div className="grid grid-cols-2 gap-4">
              <DaysField id="sla-target-days" label="Aviso de meta (dias antes)" value={form.slaTargetWarningDays} error={daysError('slaTargetWarningDays')} onChange={(v) => edit({ slaTargetWarningDays: v })} />
              <DaysField id="sla-critical-days" label="Aviso crítico (dias antes do vencimento)" value={form.slaDueCriticalDays} error={daysError('slaDueCriticalDays')} onChange={(v) => edit({ slaDueCriticalDays: v })} />
              <DaysField id="late-closure-days" label="Alerta de fechamento tardio (dias parados antes de concluir)" value={form.lateClosureThresholdDays} error={daysError('lateClosureThresholdDays')} onChange={(v) => edit({ lateClosureThresholdDays: v })} />
              <DaysField id="protocol-warning-days" label="Alerta de protocolo sem visualização (dias antes do vencimento)" value={form.protocolWarningDays} error={daysError('protocolWarningDays')} onChange={(v) => edit({ protocolWarningDays: v })} />
            </div>
            <SwitchRow
              label="Resumo diário de prazos"
              description="Envia 1 email/WhatsApp por dia (8h) listando tarefas com prazo próximo, em vez de notificação a cada tarefa"
              checked={form.slaDigestEnabled ?? false}
              onChange={(v) => edit({ slaDigestEnabled: v })}
            />
            <div className="space-y-1">
              <Label>Som customizado do escritório</Label>
              <p className="text-xs text-muted-foreground">
                Som usado no alerta sonoro em tempo real (push no navegador). MP3 ou WAV, até 500KB.
              </p>
              {config?.customSlaSoundLabel ? (
                <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-neutral-bg px-3 py-2">
                  <span className="text-sm text-foreground flex items-center gap-1.5">
                    <Volume2 size={14} />
                    {config.customSlaSoundLabel}
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={deleteSoundMutation.isPending}
                    onClick={() => deleteSoundMutation.mutate()}
                    className="flex items-center gap-1.5"
                  >
                    <Trash2 size={14} />
                    Remover
                  </Button>
                </div>
              ) : (
                <label className="flex items-center gap-2 rounded-lg border border-dashed border-border px-3 py-2 text-sm text-muted-foreground cursor-pointer hover:bg-neutral-bg">
                  <Upload size={14} />
                  {uploadSoundMutation.isPending ? 'Enviando...' : 'Escolher arquivo (.mp3/.wav)'}
                  <input
                    type="file"
                    accept="audio/mpeg,audio/wav"
                    className="hidden"
                    disabled={uploadSoundMutation.isPending}
                    onChange={(e) => {
                      const file = e.target.files?.[0]
                      if (file) uploadSoundMutation.mutate(file)
                      e.target.value = ''
                    }}
                  />
                </label>
              )}
            </div>
          </Section>

          <Section title="WhatsApp — MaximizeBot">
            <SwitchRow
              label="Habilitar WhatsApp"
              checked={form.whatsappEnabled ?? false}
              onChange={(v) => edit({ whatsappEnabled: v })}
            />
            <div className={cn('space-y-1 transition-opacity', !form.whatsappEnabled && 'opacity-40 pointer-events-none')}>
              <Label htmlFor="wb-token">Bearer Token</Label>
              <Input
                id="wb-token"
                type="text"
                value={form.maximizebotToken ?? ''}
                onChange={(e) => edit({ maximizebotToken: e.target.value })}
                placeholder="Bearer <token>"
                className="font-mono text-sm"
              />
            </div>
            {/* Outside the faded block: the token can be removed with WhatsApp turned off */}
            {config.maximizebotTokenPreview && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                <p role="status" className="min-w-0 break-words">
                  {form.maximizebotToken === null
                    ? 'O token será removido ao salvar. Sem ele, os avisos por WhatsApp param.'
                    : form.maximizebotToken?.trim()
                      ? 'O token digitado substitui o salvo ao salvar.'
                      : <>Salvo: <span className="font-mono">{config.maximizebotTokenPreview}</span></>}
                </p>
                {form.maximizebotToken === null ? (
                  <Button type="button" variant="outline" size="sm" onClick={() => edit({ maximizebotToken: undefined })}>
                    Desfazer
                  </Button>
                ) : !form.maximizebotToken?.trim() && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => edit({ maximizebotToken: null })}
                    className="flex items-center gap-1.5"
                  >
                    <Trash2 size={14} aria-hidden /> Remover token
                  </Button>
                )}
              </div>
            )}
            <div className={cn('transition-opacity', !form.whatsappEnabled && 'opacity-40 pointer-events-none')}>
              <WhatsAppTestRow hasSavedToken={!!config?.maximizebotTokenPreview} />
            </div>
          </Section>

          <Section title="E-mail">
            <SwitchRow
              label="Habilitar E-mail"
              checked={form.emailEnabled ?? false}
              onChange={(v) => edit({ emailEnabled: v })}
            />
            <p className="text-xs text-muted-foreground">
              Os emails são enviados automaticamente pelo Tramita via <span className="font-medium">notificacoes@autohubs.com.br</span>.
            </p>
            <div className={cn('space-y-1 transition-opacity', !form.emailEnabled && 'opacity-40 pointer-events-none')}>
              <Label htmlFor="test-email-to">Enviar email de teste</Label>
              <div className="flex gap-2">
                <Input
                  id="test-email-to"
                  type="email"
                  value={testEmailTo}
                  onChange={(e) => setTestEmailTo(e.target.value)}
                  placeholder="destinatario@email.com"
                />
                <Button
                  type="button"
                  variant="outline"
                  disabled={!testEmailTo || testEmailMutation.isPending}
                  onClick={() => testEmailMutation.mutate(testEmailTo)}
                  className="flex items-center gap-1.5 flex-shrink-0"
                >
                  <Send size={14} />
                  {testEmailMutation.isPending ? 'Enviando...' : 'Testar'}
                </Button>
              </div>
            </div>
          </Section>

          <div className="flex justify-end pt-2">
            <Button
              onClick={save}
              className="bg-accent hover:bg-accent-hover text-accent-foreground shadow-sm"
            >
              {saveMutation.isPending ? 'Salvando...' : 'Salvar configurações'}
            </Button>
          </div>
        </fieldset>
      )}

      {/* Aba: Histórico */}
      {tab === 'logs' && (
        <div className="space-y-4">
          {/* Filtros */}
          <div className="flex flex-wrap gap-2 items-center">
            <div className="relative flex-1 min-w-[200px]">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <input
                aria-label="Buscar logs"
                type="text"
                placeholder="Buscar por evento ou destinatário..."
                value={logSearch}
                onChange={(e) => setLogSearch(e.target.value)}
                className="w-full pl-9 pr-3 py-2 text-sm border border-border rounded-lg bg-surface text-foreground focus:outline-none focus:ring-2 focus:ring-accent"
              />
            </div>
            <div className="flex rounded-lg border border-border overflow-hidden">
              {([
                { value: '' as const,        label: 'Todos' },
                { value: 'SENT' as const,    label: 'Enviado' },
                { value: 'PENDING' as const, label: 'Pendente' },
                { value: 'FAILED' as const,  label: 'Falhou' },
              ]).map(({ value, label }) => (
                <button
                  key={value || 'all'}
                  type="button"
                  onClick={() => setLogStatus(value)}
                  className={cn(
                    'px-3 py-2 text-sm font-medium transition-colors',
                    logStatus === value ? 'bg-accent text-accent-foreground' : 'bg-surface text-muted-foreground hover:bg-neutral-bg',
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Lista */}
          <div className="bg-surface rounded-xl border border-border shadow-sm overflow-hidden">
            {logsQuery.isLoadingError ? (
              <LoadError what="o histórico de envios" query={logsQuery} />
            ) : logsQuery.isLoading ? (
              <p className="py-16 text-center text-sm text-muted-foreground">Carregando...</p>
            ) : filteredLogs.length === 0 ? (
              <div className="text-center py-16">
                <FileSearch size={36} className="mx-auto mb-3 text-muted-foreground opacity-50" />
                <p className="text-sm font-medium text-muted-foreground">Nenhum registro encontrado</p>
                <p className="text-xs text-muted-foreground mt-1">
                  {logs.length === 0 ? 'Ainda não há envios registrados.' : 'Ajuste os filtros para ver mais resultados.'}
                </p>
              </div>
            ) : (
              <>
                <div className="hidden sm:flex items-center gap-3 px-5 py-2 bg-neutral-bg border-b border-border">
                  <div className="flex-[2] text-xs font-medium text-muted-foreground">Evento</div>
                  <div className="flex-1 text-xs font-medium text-muted-foreground">Canal</div>
                  <div className="flex-1 text-xs font-medium text-muted-foreground">Destinatário</div>
                  <div className="w-24 text-xs font-medium text-muted-foreground text-right">Status</div>
                  <div className="w-32 text-xs font-medium text-muted-foreground text-right">Data</div>
                </div>
                {filteredLogs.map((log) => (
                  <div key={log.id} className="flex flex-wrap sm:flex-nowrap items-center gap-x-3 gap-y-1 px-5 py-3 border-b border-border last:border-0 text-sm">
                    <div className="basis-full sm:flex-[2] min-w-0">
                      <p className="text-foreground truncate">{EVENT_LABEL[log.event] ?? log.event}</p>
                      {notificationLogReason(log) && <p className="text-xs text-muted-foreground">{notificationLogReason(log)}</p>}
                    </div>
                    <div className="shrink-0 sm:flex-1 min-w-0">
                      <p className="text-muted-foreground truncate">{CHANNEL_LABEL[log.channel] ?? log.channel}</p>
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-muted-foreground truncate">{log.recipient}</p>
                    </div>
                    <div className="shrink-0 sm:w-24 text-right">
                      <span className={cn('text-xs font-medium px-2 py-0.5 rounded-full', STATUS_BADGE[log.status] ?? 'bg-neutral-bg text-muted-foreground')}>
                        {STATUS_LABEL[log.status] ?? log.status}
                      </span>
                    </div>
                    <div className="basis-full sm:basis-auto sm:w-32 sm:text-right">
                      <p className="text-xs text-muted-foreground">
                        {new Date(log.createdAt).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                      </p>
                    </div>
                  </div>
                ))}
              </>
            )}
          </div>

          {filteredLogs.length > 0 && (
            <p className="text-xs text-muted-foreground text-right">
              {filteredLogs.length === logs.length
                ? `${logs.length} registro${logs.length !== 1 ? 's' : ''}`
                : `Exibindo ${filteredLogs.length} de ${logs.length}`}
            </p>
          )}
        </div>
      )}
    </div>
  )
}
