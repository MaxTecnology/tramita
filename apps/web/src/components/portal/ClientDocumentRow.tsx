import { useEffect, useRef } from 'react'
import { ExternalLink, FileText, Lock, RefreshCw, Trash2, Upload } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { askConfirm } from '@/components/ui/app-dialogs'
import { UPLOAD_ACCEPT } from '@/lib/upload'
import { cn } from '@/lib/utils'
import { useReadOnly } from '@/components/shared/read-only'

export type ClientDocumentStatus = 'PENDING' | 'UPLOADED' | 'APPROVED' | 'REJECTED' | 'NOT_APPLICABLE'

// A document the office asked for, as the client sees it (Enviar documentos and process tasks)
export interface ClientDocument {
  name: string
  status: ClientDocumentStatus
  rejectionReason: string | null
  fileName: string | null
  fileUrl: string | null
  fileSize: number | null
  uploadedAt: string | null
  // The API says whether the client may still replace or take back the file (the office has not started)
  clientCanChange: boolean
}

// red = pending/refused, yellow = sent and waiting for the office, green = approved or nothing to send
const STATUS: Record<ClientDocumentStatus, { label: string; dot: string; text: string }> = {
  PENDING: { label: 'Pendente', dot: 'bg-danger-text', text: 'text-danger-text' },
  REJECTED: { label: 'Recusado', dot: 'bg-danger-text', text: 'text-danger-text' },
  UPLOADED: { label: 'Enviado — em conferência', dot: 'bg-warning-text', text: 'text-warning-text' },
  APPROVED: { label: 'Aprovado', dot: 'bg-success-text', text: 'text-success-text' },
  NOT_APPLICABLE: { label: 'Nada a enviar', dot: 'bg-success-text', text: 'text-success-text' },
}
const NO_LONGER_ASKED = { label: 'Não precisa mais enviar', dot: 'bg-muted-foreground', text: 'text-muted-foreground' }
const LOCKED_TEXT = 'O escritório já está conferindo. Para trocar o arquivo, fale na conversa.'

function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB`
  return `${Math.max(1, Math.round(bytes / 1024)).toLocaleString('pt-BR')} KB`
}

function formatWhen(iso: string): string {
  const d = new Date(iso)
  return `${d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} ${d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`
}

export function ClientDocumentRow({ doc, closed: taskClosed, busy, onUpload, onRemove, onNotApplicable }: {
  doc: ClientDocument
  // The office concluded the task: nothing more is asked
  closed: boolean
  busy: boolean
  onUpload: (file: File) => void
  onRemove: () => void
  onNotApplicable: (value: boolean) => void
}) {
  // Nothing more is asked in a company the office deactivated either
  const closed = useReadOnly() || taskClosed
  const input = useRef<HTMLInputElement>(null)
  const sendButton = useRef<HTMLButtonElement>(null)
  // After a removal the buttons that had the focus disappear: it goes to this row's "Enviar arquivo"
  const focusSendNext = useRef(false)
  const waiting = doc.status === 'PENDING' || doc.status === 'REJECTED'
  const st = closed && waiting ? NO_LONGER_ASKED : STATUS[doc.status]
  const canSend = waiting && !closed
  const canChange = doc.status === 'UPLOADED' && doc.clientCanChange && !closed
  const showFile = !!doc.fileName && doc.status !== 'NOT_APPLICABLE'
  const pick = () => input.current?.click()

  useEffect(() => {
    if (focusSendNext.current && canSend) {
      focusSendNext.current = false
      sendButton.current?.focus()
    }
  }, [canSend])

  async function remove() {
    const ok = await askConfirm({
      title: `Remover o arquivo "${doc.fileName}"?`,
      description: 'O documento volta para pendente e o escritório vê que você removeu o arquivo. Depois é só enviar o certo.',
      confirmLabel: 'Remover',
      danger: true,
    })
    if (ok) {
      focusSendNext.current = true
      onRemove()
    }
  }

  return (
    <div className="px-4 py-3">
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 text-sm font-medium text-foreground">{doc.name}</p>
        <span className={cn('flex items-center gap-1.5 whitespace-nowrap text-xs font-medium', st.text)}>
          <span className={cn('h-2 w-2 rounded-full', st.dot)} aria-hidden />
          {st.label}
        </span>
      </div>

      {doc.status === 'REJECTED' && doc.rejectionReason && !closed && (
        <p className="mt-1 text-xs text-danger-text">{doc.rejectionReason}</p>
      )}

      {showFile && (
        <div className={cn(
          'mt-2 flex items-center gap-3 rounded-md border px-3 py-2',
          doc.status === 'REJECTED' ? 'border-danger-text/30 bg-danger-bg/40' : 'border-border bg-background/60',
        )}>
          <FileText size={18} className="shrink-0 text-muted-foreground" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm text-foreground">{doc.fileName}</p>
            <p className="text-xs text-muted-foreground">
              {doc.status === 'REJECTED' ? 'Arquivo recusado' : 'Enviado'}
              {doc.fileSize != null && ` · ${formatSize(doc.fileSize)}`}
              {doc.uploadedAt && ` · ${formatWhen(doc.uploadedAt)}`}
            </p>
          </div>
          {doc.fileUrl && (
            <a
              href={doc.fileUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Abrir ${doc.fileName} (abre em nova aba)`}
              className="inline-flex shrink-0 items-center gap-1 rounded px-2 py-1 text-xs font-medium text-accent-hover hover:bg-neutral-bg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <ExternalLink size={12} aria-hidden /> Abrir
            </a>
          )}
        </div>
      )}

      <input
        ref={input}
        type="file"
        accept={UPLOAD_ACCEPT}
        className="hidden"
        tabIndex={-1}
        aria-hidden
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) onUpload(file)
        }}
      />

      {canSend && (
        <div className="mt-2 flex flex-wrap gap-2">
          <Button ref={sendButton} type="button" size="sm" onClick={pick} disabled={busy} className="gap-1.5">
            <Upload size={13} aria-hidden /> {doc.status === 'REJECTED' && showFile ? 'Enviar outro arquivo' : 'Enviar arquivo'}
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={() => onNotApplicable(true)} disabled={busy}>
            Nada a enviar
          </Button>
        </div>
      )}

      {canChange && (
        <div className="mt-2 flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="outline" onClick={pick} disabled={busy} className="gap-1.5" aria-label={`Trocar o arquivo de "${doc.name}"`}>
            <RefreshCw size={13} aria-hidden /> Trocar arquivo
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={() => void remove()} disabled={busy} className="gap-1.5 text-danger-text hover:text-danger-text" aria-label={`Remover o arquivo de "${doc.name}"`}>
            <Trash2 size={13} aria-hidden /> Remover
          </Button>
        </div>
      )}

      {doc.status === 'UPLOADED' && !doc.clientCanChange && !closed && (
        <p className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground">
          <Lock size={12} aria-hidden /> {LOCKED_TEXT}
        </p>
      )}

      {doc.status === 'NOT_APPLICABLE' && !closed && (
        <Button type="button" size="sm" variant="ghost" onClick={() => onNotApplicable(false)} disabled={busy} className="mt-1 px-2 text-xs text-muted-foreground">
          Desfazer
        </Button>
      )}
    </div>
  )
}
