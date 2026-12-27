import { newPasswordSchema } from '@/lib/password-policy'
import { z } from 'zod'

export const loginBodySchema = z.object({
  email: z.string().email('E-mail inválido'),
  password: z.string().min(1, 'Senha obrigatória'),
  // The caller knows how to ask which office to enter; without it, the first match signs in
  chooseOffice: z.boolean().optional(),
})

export const enterOfficeSchema = z.object({
  choiceToken: z.string().uuid('Código inválido'),
  accountId: z.string().min(1, 'Escolha uma contabilidade'),
})

export const refreshBodySchema = z.object({
  refreshToken: z.string().min(1, 'Refresh token obrigatório'),
})

export const logoutBodySchema = z.object({
  refreshToken: z.string().min(1, 'Refresh token obrigatório'),
})

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Senha atual obrigatória'),
  newPassword: newPasswordSchema,
  // The session in use: kept when the other ones are ended
  keepRefreshToken: z.string().uuid().optional(),
})

export const updateProfileSchema = z.object({
  name: z.string().min(2, 'Nome deve ter no mínimo 2 caracteres').optional(),
  phone: z.string().optional(),
})

export type LoginBody = z.infer<typeof loginBodySchema>
export type RefreshBody = z.infer<typeof refreshBodySchema>
export type LogoutBody = z.infer<typeof logoutBodySchema>
export type ChangePasswordBody = z.infer<typeof changePasswordSchema>
export type UpdateProfileBody = z.infer<typeof updateProfileSchema>
