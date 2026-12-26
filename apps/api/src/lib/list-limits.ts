import { z } from 'zod'

// Ceilings of the lists a request may carry: far above real use, there so that one call cannot ask for
// unbounded work. The message reaches the person.
export const LIST_LIMITS = {
  documents: 50,
  columns: 50,
  dependencies: 100,
  departments: 200,
  portalUsers: 200,
  tags: 50,
  clients: 5_000,
  accesses: 5_000,
  modelFields: 200,
  pdfPages: 500,
  pdfItems: 50_000,
} as const

export const listOf = <T extends z.ZodTypeAny>(item: T, max: number, what: string) =>
  z.array(item).max(max, `Até ${max.toLocaleString('pt-BR')} ${what} por vez`)
