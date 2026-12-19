import { z } from 'zod'

export const importIdParamsSchema = z.object({ id: z.string().cuid('Importação não encontrada') })

export type ImportIdParams = z.infer<typeof importIdParamsSchema>
