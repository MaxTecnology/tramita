import { z } from 'zod'
import { LIST_LIMITS, listOf } from '@/lib/list-limits'

export const transferSchema = z.object({
  toUserId: z.string({ required_error: 'Escolha o colaborador de destino' }).cuid('Escolha o colaborador de destino'),
  clientIds: listOf(z.string().cuid(), LIST_LIMITS.clients, 'clientes').min(1, 'Selecione ao menos um cliente'),
  departmentId: z.string().cuid().optional(),
  includeBoards: z.boolean().default(true),
  includeTasks: z.boolean().default(true),
})

export const portfolioQuerySchema = z.object({
  departmentId: z.string().cuid().optional(),
})

export type TransferBody = z.infer<typeof transferSchema>
