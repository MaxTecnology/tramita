import { AppError } from '@/errors/AppError'
import { REASON_MIN } from './tasks.schema'

export const DISREGARD_REASON_MESSAGE = 'Informe o motivo para desconsiderar a tarefa'

// Disregarding a task always says why (history and audit trail). Checked before any other status rule.
export function assertDisregardReason(reason: string | undefined): string {
  const trimmed = reason?.trim() ?? ''
  if (trimmed.length < REASON_MIN) throw new AppError(422, DISREGARD_REASON_MESSAGE)
  return trimmed
}
