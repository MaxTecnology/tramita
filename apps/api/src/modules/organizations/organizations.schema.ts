import { newPasswordSchema } from '@/lib/password-policy'
import { z } from 'zod'
import { cnpjValido, soDigitos } from '@/lib/documento'

// Date-only (AAAA-MM-DD), stored as UTC midnight
const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data inválida (use AAAA-MM-DD)')

export const updateOrgSchema = z.object({
  planId: z.string().optional(),
  subscriptionStatus: z
    .enum(['ACTIVE', 'SUSPENDED', 'CANCELLED', 'GRACE_PERIOD', 'TRIAL'])
    .optional(),
  // Direct agreement only: when the next payment is due (null clears it)
  manualNextDueDate: dateOnly.nullable().optional(),
})

export const registerOrgSchema = z.object({
  name: z.string().min(2, 'Nome obrigatório'),
  // Digits only; mandatory for a paid plan (the billing — Asaas — refuses a customer without it)
  cnpj: z.string().trim().transform((v) => soDigitos(v)).optional(),
  email: z.string().trim().toLowerCase().email('E-mail inválido'),
  phone: z.string().optional(),
  adminName: z.string().min(2, 'Nome do admin obrigatório'),
  adminPassword: newPasswordSchema,
  planId: z.string().min(1, 'Plano obrigatório'),
}).superRefine((data, ctx) => {
  if (!data.cnpj) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['cnpj'], message: 'Informe o CNPJ do escritório' })
    return
  }
  if (!cnpjValido(data.cnpj)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['cnpj'], message: 'CNPJ inválido' })
})

export const changePlanSchema = z.object({
  planId: z.string().min(1, 'planId obrigatório'),
})

export const createOrgByMasterSchema = z
  .object({
    name: z.string().min(2, 'Nome obrigatório'),
    email: z.string().trim().toLowerCase().email('E-mail inválido'),
    phone: z.string().optional(),
    cnpj: z.string().optional(),
    planId: z.string().min(1, 'Plano obrigatório'),
    adminName: z.string().min(2, 'Nome do admin obrigatório'),
    // How the office admin gets in: 'invite' sends a link to create the password; 'password' generates
    // a temporary one shown once (as before)
    access: z.enum(['invite', 'password'], { errorMap: () => ({ message: 'Forma de acesso inválida' }) }).default('invite'),
    createAsaasSubscription: z.boolean(),
    // Without Asaas the office pays by direct agreement: optional next due date
    manualNextDueDate: dateOnly.optional(),
  })
  .refine((data) => !data.createAsaasSubscription || !!data.cnpj, {
    message: 'CNPJ é obrigatório para criar assinatura na Asaas',
    path: ['cnpj'],
  })

export type UpdateOrgBody = z.infer<typeof updateOrgSchema>
export type RegisterOrgBody = z.infer<typeof registerOrgSchema>
export type ChangePlanBody = z.infer<typeof changePlanSchema>
export type CreateOrgByMasterBody = z.infer<typeof createOrgByMasterSchema>
// What callers may pass (access has a default)
export type CreateOrgByMasterInput = z.input<typeof createOrgByMasterSchema>
