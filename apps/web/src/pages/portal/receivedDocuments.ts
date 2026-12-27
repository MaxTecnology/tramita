import type { Tone } from '@/components/portal/ui'

export interface ReceivedDocument {
  id: string
  number: string
  title: string
  dueDate: string | null
  status: 'SENT' | 'VIEWED' | 'DOWNLOADED' | 'EXPIRED'
  attachmentId: string | null
  createdAt: string
  competence: string | null
  requiresPayment: boolean
  amount: string | null
  paidAt: string | null
  paidAmount: string | null
  fileUpdatedAt: string | null
  departmentName: string
}

export type DocumentState = 'paid' | 'unpaid-overdue' | 'unpaid' | 'seen' | 'unseen'

// What the client cares about first: payment (for guides), then whether they've seen it.
export function documentState(d: Pick<ReceivedDocument, 'requiresPayment' | 'paidAt' | 'status' | 'dueDate'>, overdue: boolean): DocumentState {
  if (d.requiresPayment) {
    if (d.paidAt) return 'paid'
    return overdue ? 'unpaid-overdue' : 'unpaid'
  }
  return d.status === 'SENT' || d.status === 'EXPIRED' ? 'unseen' : 'seen'
}

export const STATE_UI: Record<DocumentState, { label: string; tone: Tone }> = {
  paid: { label: 'Pago', tone: 'success' },
  'unpaid-overdue': { label: 'Vencida, não paga', tone: 'danger' },
  unpaid: { label: 'A pagar', tone: 'warning' },
  seen: { label: 'Visto', tone: 'neutral' },
  unseen: { label: 'Não visto', tone: 'info' },
}
