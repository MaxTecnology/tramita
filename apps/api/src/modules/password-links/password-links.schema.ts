import { z } from 'zod'
import { newPasswordSchema } from '@/lib/password-policy'

const token = z.string().trim().min(1, 'Link inválido').max(200, 'Link inválido')

export const forgotPasswordSchema = z.object({
  email: z.string().trim().toLowerCase().email('E-mail inválido').max(254, 'E-mail muito longo'),
})

export const inspectLinkSchema = z.object({ token })

export const usePasswordLinkSchema = z.object({
  token,
  password: newPasswordSchema,
})

export type ForgotPasswordBody = z.infer<typeof forgotPasswordSchema>
export type UsePasswordLinkBody = z.infer<typeof usePasswordLinkSchema>
