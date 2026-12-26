import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { isAxiosError } from 'axios'
import { Download, FileSpreadsheet, Send } from 'lucide-react'
import { api } from '@/lib/api'
import { cn, mensagemDeErro } from '@/lib/utils'
import { DownloadError, downloadFile } from '@/lib/download'
import { Button } from '@/components/ui/button'
import { PageHeader } from '@/components/ui/page-header'
import { FilePicker } from '@/components/ui/file-picker'
import { ListTable, ROW_OPENER, StatusTag } from '@/components/ui/list-table'
import type { ClientImportSummary, ClientImportView, InviteRunAnswer } from '@/types'
import { isRunOpen, runAnswerText } from '@/pages/app/settings/inviteRunText'
import { importProgress, importStatusLabel, isImportRunning } from './clientImportStatus'
import { LoadError } from '@/components/ui/load-error'

const POLL_MS = 2000
const XLSX_ACCEPT = '.xlsx'

const dateTime = (iso: string) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })

export default function ClientImport() {
  const queryClient = useQueryClient()
  const [params, setParams] = useSearchParams()
  const importId = params.get('id')
  const [file, setFile] = useState<File | null>(null)
  const [templateError, setTemplateError] = useState<string | null>(null)
  const [downloading, setDownloading] = useState(false)

  const open = (id: string | null) => setParams(id ? { id } : {}, { replace: true })

  const historyQuery = useQuery({
    queryKey: ['client-imports'],
    queryFn: () => api.get<ClientImportSummary[]>('/clients/import').then((r) => r.data),
  })
  const { data: history = [], isLoading: historyLoading } = historyQuery

  const currentQuery = useQuery({
    queryKey: ['client-import', importId],
    queryFn: () => api.get<ClientImportView>(`/clients/import/${importId}`).then((r) => r.data),
    enabled: !!importId,
    refetchInterval: (query) => (query.state.data && isImportRunning(query.state.data.status) ? POLL_MS : false),
  })
  const { data: current } = currentQuery

  // The history row of the import on screen follows its status (polling only refreshes the detail)
  const currentStatus = current?.status
  useEffect(() => {
    if (currentStatus) queryClient.invalidateQueries({ queryKey: ['client-imports'] })
  }, [currentStatus, queryClient])

  const show = (view: ClientImportView) => {
    queryClient.setQueryData(['client-import', view.id], view)
    queryClient.invalidateQueries({ queryKey: ['client-imports'] })
    open(view.id)
  }

  const upload = useMutation({
    mutationFn: async (sheet: File) => {
      const form = new FormData()
      form.append('file', sheet)
      return (await api.post<ClientImportView>('/clients/import', form)).data
    },
    onSuccess: (view) => { setFile(null); show(view) },
    onError: (err) => toast.error(mensagemDeErro(err, 'Não foi possível ler a planilha')),
  })

  const confirm = useMutation({
    mutationFn: async (id: string) => (await api.post<ClientImportView>(`/clients/import/${id}/confirm`)).data,
    onSuccess: show,
    onError: (err, id) => {
      // Already confirmed (double click, another tab) or expired: the import as it is now says which
      if (isAxiosError(err) && err.response?.status === 409) {
        void queryClient.invalidateQueries({ queryKey: ['client-import', id] })
        void queryClient.invalidateQueries({ queryKey: ['client-imports'] })
        return
      }
      toast.error(mensagemDeErro(err, 'Não foi possível confirmar a importação'))
    },
  })

  const download = async (url: string, name: string, onError: (e: DownloadError) => void) => {
    setDownloading(true)
    try {
      await downloadFile(url, name)
    } catch (err) {
      if (err instanceof DownloadError) onError(err)
      else toast.error('Não foi possível baixar o arquivo. Tente de novo.')
    } finally {
      setDownloading(false)
    }
  }

  const downloadTemplate = () => {
    setTemplateError(null)
    void download('/clients/import/template', 'modelo-importacao-clientes.xlsx', (e) => {
      if (e.status === 409) setTemplateError(e.message)
      else toast.error(e.message)
    })
  }

  return (
    <div className="p-4 md:p-6">
      <PageHeader
        title="Importar clientes"
        description="Cadastre vários clientes de uma vez pelo modelo do escritório. Nada é gravado antes de você conferir a prévia."
        back={{ to: '/app/clients', label: 'Clientes' }}
      />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <section aria-labelledby="step-template" className="rounded-lg border border-border bg-surface p-4">
          <h2 id="step-template" className="text-sm font-semibold text-foreground">1. Baixe o modelo</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            A planilha já vem com os departamentos e as pessoas da equipe para escolher. Preencha uma linha por cliente.
          </p>
          <Button variant="outline" className="mt-3 gap-1.5" onClick={downloadTemplate} disabled={downloading}>
            <Download size={16} aria-hidden /> Baixar modelo
          </Button>
          {templateError && (
            <div role="alert" className="mt-3 rounded-md bg-warning-bg px-3 py-2 text-sm text-warning-text">
              <p>{templateError}</p>
              <p className="mt-1">
                Abra <Link className="font-medium underline" to="/app/settings/departments">Departamentos</Link> e{' '}
                <Link className="font-medium underline" to="/app/users">Usuários</Link>.
              </p>
            </div>
          )}
        </section>

        <section aria-labelledby="step-upload" className="rounded-lg border border-border bg-surface p-4">
          <h2 id="step-upload" className="text-sm font-semibold text-foreground">2. Envie a planilha preenchida</h2>
          <form
            className="mt-3 flex flex-wrap items-end gap-3"
            onSubmit={(e) => { e.preventDefault(); if (file) upload.mutate(file) }}
          >
            <FilePicker label="Planilha preenchida (.xlsx)" file={file} onChange={setFile} accept={XLSX_ACCEPT} />
            <Button type="submit" disabled={!file || upload.isPending} className="gap-1.5">
              <FileSpreadsheet size={16} aria-hidden /> {upload.isPending ? 'Lendo planilha…' : 'Enviar planilha'}
            </Button>
          </form>
        </section>
      </div>

      {currentQuery.isLoadingError && <LoadError what="a importação" query={currentQuery} />}
      {current && (
        <ImportDetail
          view={current}
          confirming={confirm.isPending}
          onConfirm={() => confirm.mutate(current.id)}
          downloading={downloading}
          onDownloadErrors={() => void download(`/clients/import/${current.id}/errors.xlsx`, 'linhas-com-erro.xlsx', (e) => toast.error(e.message))}
        />
      )}

      <section aria-labelledby="history" className="mt-6">
        <h2 id="history" className="mb-2 text-sm font-semibold text-foreground">Importações anteriores</h2>
        <ListTable<ClientImportSummary>
          label="Importações anteriores"
          loading={historyLoading}
          query={historyQuery}
          what="as importações"
          interactive
          rows={history}
          rowKey={(i) => i.id}
          empty={<p className="text-sm text-muted-foreground">Nenhuma importação ainda.</p>}
          columns={[
            {
              header: 'Arquivo',
              width: 'minmax(0,2fr)',
              cell: (i) => <button type="button" className={ROW_OPENER} onClick={() => open(i.id)}>{i.fileName}</button>,
            },
            { header: 'Enviada em', width: 'minmax(0,1fr)', cell: (i) => <span className="text-sm text-muted-foreground">{dateTime(i.createdAt)}</span> },
            { header: 'Por', width: 'minmax(0,1fr)', cell: (i) => <span className="text-sm text-muted-foreground">{i.createdByName ?? '—'}</span> },
            { header: 'Situação', width: '7rem', cell: (i) => <StatusTag>{importStatusLabel(i.status)}</StatusTag> },
            {
              header: 'Criados / erros',
              width: '8rem',
              align: 'right',
              cell: (i) => <span className="text-sm tabular-nums">{i.totals.created} / {i.totals.error}</span>,
            },
          ]}
        />
      </section>
    </div>
  )
}

function ImportDetail({ view, confirming, onConfirm, downloading, onDownloadErrors }: {
  view: ClientImportView
  confirming: boolean
  onConfirm: () => void
  downloading: boolean
  onDownloadErrors: () => void
}) {
  const errorsButton = view.totals.error > 0 && (
    <Button variant="outline" className="gap-1.5" onClick={onDownloadErrors} disabled={downloading}>
      <Download size={16} aria-hidden /> Baixar linhas com erro
    </Button>
  )

  return (
    <section aria-labelledby="current-import" className="mt-6 rounded-lg border border-border bg-surface p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="current-import" className="text-sm font-semibold text-foreground">{view.fileName}</h2>
        <StatusTag>{importStatusLabel(view.status)}</StatusTag>
      </div>

      {view.status === 'PREVIEW' && (
        <PreviewStep view={view} confirming={confirming} onConfirm={onConfirm} errorsButton={errorsButton} />
      )}
      {isImportRunning(view.status) && <ProgressStep view={view} />}
      {(view.status === 'DONE' || view.status === 'FAILED') && <ResultStep view={view} errorsButton={errorsButton} />}
    </section>
  )
}

function PreviewStep({ view, confirming, onConfirm, errorsButton }: {
  view: ClientImportView
  confirming: boolean
  onConfirm: () => void
  errorsButton: React.ReactNode
}) {
  const [onlyErrors, setOnlyErrors] = useState(false)
  const problems = onlyErrors ? view.problems.filter((p) => p.level === 'error') : view.problems
  const totals = [
    { label: 'Prontos', value: view.totals.ready, tone: 'text-success-text' },
    { label: 'Ignorados (já existem)', value: view.totals.skipped, tone: 'text-muted-foreground' },
    { label: 'Com erro', value: view.totals.error, tone: view.totals.error > 0 ? 'text-danger-text' : 'text-muted-foreground' },
  ]
  const ready = view.totals.ready

  return (
    <div className="mt-3 space-y-4">
      <ul aria-label="Resumo da prévia" className="grid gap-3 sm:grid-cols-3">
        {totals.map((t) => (
          <li key={t.label} className="rounded-md border border-border px-3 py-2.5">
            <span className="block text-xs text-muted-foreground">{t.label}</span>
            <span className={cn('text-2xl font-semibold tabular-nums', t.tone)}>{t.value}</span>
          </li>
        ))}
      </ul>

      {view.blockReason && (
        <p role="status" className="rounded-md bg-warning-bg px-3 py-2 text-sm font-medium text-warning-text">{view.blockReason}</p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={onConfirm} disabled={!view.canConfirm || confirming}>
          {ready === 1 ? 'Importar 1 cliente' : `Importar ${ready} clientes`}
        </Button>
        {errorsButton}
        <span className="text-xs text-muted-foreground">Vagas livres no plano: {view.freeSlots}</span>
      </div>

      {view.problems.length > 0 && (
        <div>
          <label className="mb-2 flex w-fit cursor-pointer select-none items-center gap-2 text-sm text-muted-foreground">
            <input
              type="checkbox"
              checked={onlyErrors}
              onChange={(e) => setOnlyErrors(e.target.checked)}
              className="h-4 w-4 rounded border-border accent-[var(--color-accent)]"
            />
            Só erros
          </label>
          <div className="overflow-x-auto rounded-md border border-border">
            <table aria-label="Problemas encontrados" className="w-full text-left text-sm">
              <thead className="bg-neutral-bg/60 text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">Linha</th>
                  <th scope="col" className="px-3 py-2 font-medium">Coluna</th>
                  <th scope="col" className="px-3 py-2 font-medium">O que fazer</th>
                  <th scope="col" className="px-3 py-2 font-medium">Tipo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {problems.map((p, i) => (
                  <tr key={`${p.rowNumber}-${i}`}>
                    <td className="px-3 py-2 tabular-nums">{p.rowNumber}</td>
                    <td className="px-3 py-2 text-muted-foreground">{p.column ?? '—'}</td>
                    <td className="px-3 py-2">{p.message}</td>
                    <td className="px-3 py-2">
                      <span className={cn('rounded px-1.5 py-0.5 text-xs', p.level === 'error' ? 'bg-danger-bg text-danger-text' : 'bg-warning-bg text-warning-text')}>
                        {p.level === 'error' ? 'Erro' : 'Aviso'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}

function ProgressStep({ view }: { view: ClientImportView }) {
  const { done, of } = importProgress(view.totals)
  const percent = of > 0 ? Math.round((done / of) * 100) : 0
  return (
    <div className="mt-3 space-y-2">
      <p className="text-sm text-muted-foreground">
        {view.status === 'QUEUED' ? 'Na fila para começar.' : 'Cadastrando os clientes.'} Você pode sair desta tela: a importação continua.
      </p>
      <div
        role="progressbar"
        aria-label="Progresso da importação"
        aria-valuemin={0}
        aria-valuemax={of}
        aria-valuenow={done}
        className="h-2 overflow-hidden rounded-full bg-neutral-bg"
      >
        <div className="h-full rounded-full bg-accent transition-[width] motion-reduce:transition-none" style={{ width: `${percent}%` }} />
      </div>
      <p className="text-sm font-medium tabular-nums text-foreground">{done} de {of}</p>
    </div>
  )
}

function ResultStep({ view, errorsButton }: { view: ClientImportView; errorsButton: React.ReactNode }) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const sendInvites = useMutation({
    mutationFn: async () => (await api.post<InviteRunAnswer>('/client-users/invites/runs', { importId: view.id })).data,
    onSuccess: (answer) => {
      toast.success(runAnswerText(answer))
      queryClient.setQueryData(['invite-run'], answer.run)
      void queryClient.invalidateQueries({ queryKey: ['client-users'] })
      // The progress lives there; with nobody to invite there is nothing to follow
      if (isRunOpen(answer.run)) navigate('/app/settings/client-users')
    },
    onError: (err) => toast.error(mensagemDeErro(err, 'Não foi possível enviar os convites')),
  })
  const created = view.totals.created

  return (
    <div className="mt-3 space-y-3">
      {view.status === 'FAILED' && (
        <p role="status" className="rounded-md bg-danger-bg px-3 py-2 text-sm text-danger-text">
          A importação parou antes do fim. Os clientes já criados ficaram; baixe as linhas com erro e envie de novo o que faltou.
        </p>
      )}
      <p className="text-sm font-medium text-foreground">
        {created === 1 ? '1 cliente criado' : `${created} clientes criados`}, {view.totals.error} com erro
      </p>
      <p className="max-w-2xl text-sm text-muted-foreground">
        Os contatos do portal foram cadastrados sem convite. Envie quando quiser: só vai para quem nunca recebeu, em dias úteis, das 9h às 18h.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {created > 0 && (
          <Button onClick={() => sendInvites.mutate()} disabled={sendInvites.isPending} className="gap-1.5">
            <Send size={16} aria-hidden /> Enviar convites
          </Button>
        )}
        {errorsButton}
        <Link
          to="/app/clients"
          className="rounded-md px-3 py-2 text-sm font-medium text-foreground hover:bg-neutral-bg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          Ver clientes
        </Link>
      </div>
    </div>
  )
}
