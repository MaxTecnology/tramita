import { newPasswordSchema } from '@/lib/password-policy'
import { z } from 'zod'

const accessSchema = z.object({
  clientId: z.string().cuid(),
  departmentId: z.string().cuid(),
})

export const createClientUserSchema = z.object({
  name: z.string().min(2),
  email: z.string().trim().toLowerCase().email('E-mail inválido'),
  // Without a password the person gets an invite to create theirs (e-mail, and WhatsApp when the
  // office has it on)
  password: newPasswordSchema.optional(),
  phone: z.string().optional(),
  isActive: z.boolean().default(true),
  accesses: z.array(accessSchema).min(1, 'Selecione pelo menos um cliente e departamento'),
})

export const updateClientUserSchema = z.object({
  name: z.string().min(2).optional(),
  email: z.string().trim().toLowerCase().email('E-mail inválido').optional(),
  password: newPasswordSchema.optional(),
  phone: z.string().nullable().optional(),
  isActive: z.boolean().optional(),
  accesses: z.array(accessSchema).min(1, 'Selecione pelo menos um cliente e departamento').optional(),
})

export type CreateClientUserBody = z.infer<typeof createClientUserSchema>
export type UpdateClientUserBody = z.infer<typeof updateClientUserSchema>

// Previous version of the batch (screens open since before the deploy); importId narrows it to one import
export const sendPendingInvitesSchema = z.object({ importId: z.string().cuid('Importação não encontrada').optional() })
