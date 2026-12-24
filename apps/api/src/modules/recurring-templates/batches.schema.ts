import { z } from 'zod'

const ids = (max: number, message: string) => z.array(z.string().cuid()).min(1).max(max, message)

// Three places, one request: a client (clientIds + templateIds), a recurrence (the same) and the whole office
// (neither, by month)
export const batchSchema = z.object({
  templateIds: ids(200, 'Selecione até 200 recorrências por vez').optional(),
  clientIds: ids(10_000, 'Selecione até 10.000 clientes por vez').optional(),
  // Due months. None, when linking: only links, and the automatic control starts at the next month to open
  months: z.array(z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Mês inválido')).max(25),
  // Links the chosen clients to the chosen recurrences before creating
  link: z.boolean().default(false),
  // Also what was left out before (a skipped month, a deleted task)
  includeSkipped: z.boolean().default(false),
}).superRefine((b, ctx) => {
  if (b.link && (!b.templateIds || !b.clientIds)) ctx.addIssue({ code: 'custom', message: 'Escolha as recorrências e os clientes para vincular' })
  if (!b.link && b.months.length === 0) ctx.addIssue({ code: 'custom', message: 'Escolha ao menos um mês' })
})

export type BatchInput = z.infer<typeof batchSchema>
export const batchIdParamsSchema = z.object({ id: z.string().cuid('Lote não encontrado') })
export const clientParamsSchema = z.object({ clientId: z.string().cuid() })
