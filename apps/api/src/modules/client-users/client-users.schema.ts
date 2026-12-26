import { newPasswordSchema } from '@/lib/password-policy'
import { z } from 'zod'
import { LIST_LIMITS, listOf } from '@/lib/list-limits'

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
  accesses: listOf(accessSchema, LIST_LIMITS.accesses, 'acessos').min(1, 'Selecione pelo menos um cliente e departamento'),
})

export const updateClientUserSchema = z.object({
  name: z.string().min(2).optional(),
  email: z.string().trim().toLowerCase().email('E-mail inválido').optional(),
  password: newPasswordSchema.optional(),
  phone: z.string().nullable().optional(),
  isActive: z.boolean().optional(),
  accesses: listOf(accessSchema, LIST_LIMITS.accesses, 'acessos').min(1, 'Selecione pelo menos um cliente e departamento').optional(),
})

export type CreateClientUserBody = z.infer<typeof createClientUserSchema>
export type UpdateClientUserBody = z.infer<typeof updateClientUserSchema>
