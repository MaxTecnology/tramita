import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { isAxiosError } from 'axios'
import { toast } from 'sonner'
import { Download, FileSpreadsheet } from 'lucide-react'
import { api } from '@/lib/api'
import { cn, mensagemDeErro } from '@/lib/utils'
import { DownloadError, downloadFile } from '@/lib/download'
import { Button } from '@/components/ui/button'
import { PageHeader, SETTINGS_BACK } from '@/components/ui/page-header'
import { FilePicker } from '@/components/ui/file-picker'
import { ListTable, ROW_OPENER, StatusTag } from '@/components/ui/list-table'
import type { TemplateImportRow, TemplateImportRowOutcome, TemplateImportSheet, TemplateImportSummary, TemplateImportView } from '@/types'
import { IMPORT_SHEETS, confirmLabel, nextLine, problemLine, problemsBySheet, statusLabel } from './templateImportView'
import { LoadError } from '@/components/ui/load-error'

const XLSX_ACCEPT = '.xlsx'
const LIST_KEY = ['template-imports']
const PARENT_SHEETS: TemplateImportSheet[] = ['Recorrentes', 'OS']

const OUTCOME_LABEL: Record<TemplateImportRowOutcome, string> = {
  create: 'A criar', skip: 'Pulada (já existe)', ignored: 'Ignorada', error: 'Com erro',
}
const OUTCOME_TONE: Record<TemplateImportRowOutcome, string> = {
  create: 'bg-success-bg text-success-text',
  skip: 'bg-neutral-bg text-muted-foreground',
  ignored: 'bg-neutral-bg text-muted-foreground',
  error: 'bg-danger-bg text-danger-text',
}

const dateTime = (iso: string) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })

// "2 a criar, 1 pulada, 1 com erro" (zeros left out, except when the sheet has no rows at all)
function sheetSummary(rows: TemplateImportRow[]): string {
  const count = (o: TemplateImportRowOutcome) => rows.filter((r) => r.outcome === o).length
  const parts = [
    [count('create'), 'a criar', 'a criar'],
    [count('skip'), 'pulada', 'puladas'],
    [count('ignored'), 'ignorada', 'ignoradas'],
    [count('error'), 'com erro', 'com erro'],
  ] as const
  const shown = parts.filter(([n]) => n > 0).map(([n, one, many]) => `${n} ${n === 1 ? one : many}`)
  return shown.length > 0 ? shown.join(', ') : 'nenhuma linha'
}

export default function TemplateImport() {
  const queryClient = useQueryClient()
  const [params, setParams] = useSearchParams()
  const importId = params.get('id')
  const [file, setFile] = useState<File | null>(null)
  const [templateError, setTemplateError] = useState<string | null>(null)
  const [downloading, setDownloading] = useState(false)

  const open = (id: string | null) => setParams(id ? { id } : {}, { replace: true })

  const historyQuery = useQuery({
    queryKey: LIST_KEY,
    queryFn: () => api.get<TemplateImportSummary[]>('/template-imports').then((r) => r.data),
  })
  const { data: history = [], isLoading: historyLoading } = historyQuery

  const currentQuery = useQuery({
    queryKey: ['template-import', importId],
    queryFn: () => api.get<TemplateImportView>(`/template-imports/${importId}`).then((r) => r.data),
    enabled: !!importId,
  })
  const { data: current } = currentQuery

  const show = (view: TemplateImportView) => {
    queryClient.setQueryData(['template-import', view.id], view)
    queryClient.invalidateQueries({ queryKey: LIST_KEY })
    open(view.id)
  }

  const upload = useMutation({
    mutationFn: async (sheet: File) => {
      const form = new FormData()
      form.append('file', sheet)
      return (await api.post<TemplateImportView>('/template-imports', form)).data
    },
    onSuccess: (view) => { setFile(null); show(view) },
    onError: (err) => toast.error(mensagemDeErro(err, 'Não foi possível ler a planilha')),
  })

  const confirm = useMutation({
    mutationFn: async (id: string) => (await api.post<TemplateImportView>(`/template-imports/${id}/confirm`)).data,
    onSuccess: (view) => {
      show(view)
      // What was created shows up in both lists
      queryClient.invalidateQueries({ queryKey: ['recurring-templates'] })
      queryClient.invalidateQueries({ queryKey: ['os-models'] })
      toast.success('Importação concluída')
    },
    onError: (err, id) => {
      toast.error(mensagemDeErro(err, 'Não foi possível confirmar a importação'))
      // 409: the preview was updated (or the import was already confirmed / expired): show what is stored now
      if (isAxiosError(err) && err.response?.status === 409) {
        queryClient.invalidateQueries({ queryKey: ['template-import', id] })
        queryClient.invalidateQueries({ queryKey: LIST_KEY })
      }
    },
  })

  const downloadTemplate = async () => {
    setTemplateError(null)
    setDownloading(true)
    try {
      await downloadFile('/template-imports/template', 'modelo-importacao-tarefas-os.xlsx')
    } catch (err) {
      if (err instanceof DownloadError && err.status === 409) setTemplateError(err.message)
      else if (err instanceof DownloadError) toast.error(err.message)
      else toast.error('Não foi possível baixar o arquivo. Tente de novo.')
    } finally {
      setDownloading(false)
    }
  }

  return (
    <div className="p-4 md:p-6">
      <PageHeader
        back={SETTINGS_BACK}
        title="Importar tarefas e OS"
        description="Cadastre tarefas recorrentes e modelos de OS de uma vez pelo modelo do escritório. Nada é gravado antes de você conferir a prévia."
      />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <section aria-labelledby="step-template" className="rounded-lg border border-border bg-surface p-4">
          <h2 id="step-template" className="text-sm font-semibold text-foreground">1. Baixe o modelo</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            A planilha tem uma aba para tarefas recorrentes, uma para OS, uma para vencimentos por estado ou cidade e uma para documentos.
            Os departamentos e os tipos do robô já vêm para escolher.
          </p>
          <Button variant="outline" className="mt-3 gap-1.5" onClick={() => void downloadTemplate()} disabled={downloading}>
            <Download size={16} aria-hidden /> Baixar modelo
          </Button>
          {templateError && (
            <div role="alert" className="mt-3 rounded-md bg-warning-bg px-3 py-2 text-sm text-warning-text">
              <p>{templateError}</p>
              <p className="mt-1">
                Abra <Link className="font-medium underline" to="/app/settings/departments">Configurações › Departamentos</Link>.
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
      {current && <ImportDetail view={current} confirming={confirm.isPending} onConfirm={() => confirm.mutate(current.id)} />}

      <section aria-labelledby="history" className="mt-6">
        <h2 id="history" className="mb-2 text-sm font-semibold text-foreground">Importações anteriores</h2>
        <ListTable<TemplateImportSummary>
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
            { header: 'Por', width: 'minmax(0,1fr)', cell: (i) => <span className="text-sm text-muted-foreground">{i.createdBy ?? '—'}</span> },
            { header: 'Situação', width: '7rem', cell: (i) => <StatusTag>{statusLabel(i.status)}</StatusTag> },
            {
              header: 'Tarefas / OS',
              width: '7rem',
              align: 'right',
              cell: (i) => <span className="text-sm tabular-nums">{i.counts.recurringToCreate} / {i.counts.osToCreate}</span>,
            },
          ]}
        />
      </section>
    </div>
  )
}

function ImportDetail({ view, confirming, onConfirm }: { view: TemplateImportView; confirming: boolean; onConfirm: () => void }) {
  return (
    <section aria-labelledby="current-import" className="mt-6 rounded-lg border border-border bg-surface p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="current-import" className="text-sm font-semibold text-foreground">{view.fileName}</h2>
        <StatusTag>{statusLabel(view.status)}</StatusTag>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        Enviada em {dateTime(view.createdAt)}{view.createdBy ? ` por ${view.createdBy}` : ''}
        {view.confirmedAt && `. Importada em ${dateTime(view.confirmedAt)}${view.confirmedBy ? ` por ${view.confirmedBy}` : ''}`}
      </p>

      {view.status === 'PREVIEW' && <PreviewStep view={view} confirming={confirming} onConfirm={onConfirm} />}
      {view.status === 'EXPIRED' && (
        <p role="status" className="mt-3 rounded-md bg-warning-bg px-3 py-2 text-sm text-warning-text">
          A prévia expirou. Envie a planilha de novo.
        </p>
      )}
      {view.status === 'IMPORTED' && view.result && <ResultStep result={view.result} />}
    </section>
  )
}

function PreviewStep({ view, confirming, onConfirm }: { view: TemplateImportView; confirming: boolean; onConfirm: () => void }) {
  const { counts, preview } = view
  const totals = [
    { label: 'Tarefas a criar', value: counts.recurringToCreate, tone: 'text-success-text' },
    { label: 'OS a criar', value: counts.osToCreate, tone: 'text-success-text' },
    { label: 'Puladas (já existem)', value: counts.skipped, tone: 'text-muted-foreground' },
    { label: 'Com erro', value: counts.errors, tone: counts.errors > 0 ? 'text-danger-text' : 'text-muted-foreground' },
  ]
  const bySheet = problemsBySheet(view)
  const problems = [...preview.problems.filter((p) => !p.sheet), ...IMPORT_SHEETS.flatMap((s) => bySheet[s])]

  return (
    <div className="mt-3 space-y-4">
      <ul aria-label="Resumo da prévia" className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {totals.map((t) => (
          <li key={t.label} className="rounded-md border border-border px-3 py-2.5">
            <span className="block text-xs text-muted-foreground">{t.label}</span>
            <span className={cn('text-2xl font-semibold tabular-nums', t.tone)}>{t.value}</span>
          </li>
        ))}
      </ul>

      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={onConfirm} disabled={!view.canConfirm || confirming}>{confirmLabel(counts)}</Button>
        {!view.canConfirm && (
          <span className="text-xs text-muted-foreground">
            {counts.errors > 0 ? 'Corrija os erros na planilha e envie de novo.' : 'Não há nada novo para importar.'}
          </span>
        )}
      </div>

      {problems.length > 0 && (
        <div>
          <h3 className="mb-2 text-sm font-semibold text-foreground">Problemas</h3>
          <ul aria-label="Problemas encontrados" className="divide-y divide-border rounded-md border border-border text-sm">
            {problems.map((p, i) => (
              <li key={`${p.sheet}-${p.rowNumber}-${i}`} className="flex items-start justify-between gap-3 px-3 py-2">
                <span>{problemLine(p)}</span>
                <span className={cn('shrink-0 rounded px-1.5 py-0.5 text-xs', p.level === 'error' ? 'bg-danger-bg text-danger-text' : 'bg-warning-bg text-warning-text')}>
                  {p.level === 'error' ? 'Erro' : 'Aviso'}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        {IMPORT_SHEETS.map((sheet) => {
          const rows = preview.rows.filter((r) => r.sheet === sheet)
          const parent = PARENT_SHEETS.includes(sheet)
          return (
            <section key={sheet} aria-label={`Aba ${sheet}`} className="rounded-md border border-border p-3">
              <h3 className="text-sm font-semibold text-foreground">{sheet}</h3>
              <p className="text-xs text-muted-foreground">{sheetSummary(rows)}</p>
              {parent && rows.length > 0 && (
                <ul className="mt-2 divide-y divide-border text-sm">
                  {rows.map((r) => (
                    <li key={r.rowNumber} className="py-1.5">
                      <div className="flex items-baseline justify-between gap-2">
                        <span><span className="tabular-nums text-muted-foreground">linha {r.rowNumber}</span> {r.name}</span>
                        <span className={cn('shrink-0 rounded px-1.5 py-0.5 text-xs', OUTCOME_TONE[r.outcome])}>{OUTCOME_LABEL[r.outcome]}</span>
                      </div>
                      {sheet === 'Recorrentes' && r.outcome === 'create' && (preview.next[String(r.rowNumber)] ?? []).map((o, i) => (
                        <p key={i} className="text-xs text-muted-foreground">{nextLine(o)}</p>
                      ))}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )
        })}
      </div>
    </div>
  )
}

function ResultStep({ result }: { result: NonNullable<TemplateImportView['result']> }) {
  const linkClass = 'font-medium text-foreground underline decoration-border underline-offset-2 hover:decoration-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'
  const groups = [
    { title: 'Tarefas recorrentes criadas', items: result.recurring, href: (id: string) => `/app/settings/recurring-templates/${id}/manage` },
    { title: 'Modelos de OS criados', items: result.os, href: (id: string) => `/app/settings/os-models/${id}/edit` },
  ].filter((g) => g.items.length > 0)

  return (
    <div className="mt-3 space-y-3">
      <p className="max-w-2xl text-sm text-muted-foreground">
        As tarefas recorrentes ainda não têm clientes. Abra cada uma para vincular os clientes e gerar as tarefas.
      </p>
      <div className="grid gap-4 lg:grid-cols-2">
        {groups.map((g) => (
          <div key={g.title}>
            <h3 className="mb-1 text-sm font-semibold text-foreground">{g.title} ({g.items.length})</h3>
            <ul className="space-y-1 text-sm">
              {g.items.map((item) => (
                <li key={item.id}><Link className={linkClass} to={g.href(item.id)}>{item.name}</Link></li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </div>
  )
}
