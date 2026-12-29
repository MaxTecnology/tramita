import { daysUntil } from '@/lib/format'
import type { PortalDocument } from '@/lib/queries'
import type { Tone } from '@/ui/kit'

// What the client cares about first: the payment of a guide, then whether they have seen it.
// Same rules and words as apps/web/src/pages/portal/receivedDocuments.ts
export function situationOf(d: Pick<PortalDocument, 'requiresPayment' | 'paidAt' | 'status' | 'dueDate'>): { label: string; tone: Tone; late: boolean } {
  const late = d.dueDate !== null && daysUntil(d.dueDate) < 0
  if (d.requiresPayment) {
    if (d.paidAt) return { label: 'Pago', tone: 'success', late }
    return late ? { label: 'Vencida, não paga', tone: 'danger', late } : { label: 'A pagar', tone: 'warning', late }
  }
  return d.status === 'SENT' || d.status === 'EXPIRED' ? { label: 'Não visto', tone: 'info', late } : { label: 'Visto', tone: 'neutral', late }
}

export const EVENTS: Record<string, string> = {
  SENT: 'Enviado pelo escritório',
  VIEWED: 'Visualizado',
  DOWNLOADED: 'Baixado',
  EXPIRED: 'Venceu sem visualização',
  PAID: 'Marcado como pago',
  UNPAID: 'Pagamento desfeito',
  AMOUNT_CHANGED: 'Valor ou vencimento corrigido pelo escritório',
  REPLACED: 'Documento atualizado pelo escritório',
  CANCELLED: 'Cancelado',
}
