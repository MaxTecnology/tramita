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

// Answer of POST /client-users/invites/send-pending: queued go out now; waiting are past the office's
// daily limit and go with a new click tomorrow. Optional: during a deploy the API may still be the old one
export interface PendingInvitesAnswer { queued: number; waiting?: number; dailyLimit?: number }

export function invitesToast({ queued, waiting, dailyLimit }: PendingInvitesAnswer): { level: 'success' | 'warning'; message: string } {
  const going = queued === 1 ? '1 convite será enviado' : `${queued} convites serão enviados`
  if (!waiting) return { level: 'success', message: queued === 0 ? 'Nenhum contato sem convite' : going }
  if (queued === 0) {
    const rest = waiting === 1 ? 'o contato que falta' : `os ${waiting} que faltam`
    return { level: 'warning', message: `O limite de ${dailyLimit} convites por dia já foi atingido. Envie de novo amanhã para ${rest}.` }
  }
  const rest = waiting === 1 ? 'o contato que falta' : `os outros ${waiting}`
  return { level: 'warning', message: `${going} hoje. O limite é de ${dailyLimit} por dia: envie de novo amanhã para ${rest}.` }
}
