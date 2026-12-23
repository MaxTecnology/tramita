import { z } from 'zod'

// Who the batch invites: everyone who never got an invite, the clients of one import, or chosen clients
export const inviteAudienceSchema = z.object({
  importId: z.string().cuid('Importação não encontrada').optional(),
  clientIds: z.array(z.string().cuid('Cliente não encontrado')).min(1, 'Escolha ao menos um cliente').max(5000, 'Escolha até 5.000 clientes por vez').optional(),
}).refine((a) => !(a.importId && a.clientIds), { message: 'Envie a importação ou os clientes, não os dois.' })

export const inviteRunParamsSchema = z.object({ id: z.string().cuid('Envio de convites não encontrado') })

export type InviteAudience = z.infer<typeof inviteAudienceSchema>
