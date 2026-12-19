import type { ClientImportStatus, ClientImportTotals } from '@/types'

const LABELS: Record<ClientImportStatus, string> = {
  PREVIEW: 'Prévia',
  QUEUED: 'Na fila',
  RUNNING: 'Importando',
  DONE: 'Concluída',
  FAILED: 'Falhou',
}

export function importStatusLabel(status: ClientImportStatus): string {
  return LABELS[status]
}

export function isImportRunning(status: ClientImportStatus): boolean {
  return status === 'QUEUED' || status === 'RUNNING'
}

// Rows the worker already handled out of the ready ones. The error total also holds the rows that
// had errors in the preview (total − ready − skipped), which are not progress.
export function importProgress(t: ClientImportTotals): { done: number; of: number } {
  const previewErrors = Math.max(0, t.total - t.ready - t.skipped)
  const done = t.created + Math.max(0, t.error - previewErrors)
  return { done: Math.min(done, t.ready), of: t.ready }
}

export function invitesToast(queued: number): string {
  if (queued === 0) return 'Nenhum contato sem convite'
  return queued === 1 ? '1 convite será enviado' : `${queued} convites serão enviados`
}
