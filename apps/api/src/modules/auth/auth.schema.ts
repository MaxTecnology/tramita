import { newPasswordSchema } from '@/lib/password-policy'
import { z } from 'zod'
import { PUSH_TOKEN } from '@/lib/expo-push'

export const loginBodySchema = z.object({
  // Capped: the e-mail becomes a key in Redis, and both arrive from anyone
  email: z.string().email('E-mail inválido').max(254, 'E-mail muito longo'),
  password: z.string().min(1, 'Senha obrigatória').max(1000, 'Senha muito longa'),
  // The caller knows how to ask which office to enter; without it, the first match signs in
  chooseOffice: z.boolean().optional(),
})

export const enterOfficeSchema = z.object({
  choiceToken: z.string().uuid('Código inválido'),
  accountId: z.string().min(1, 'Escolha uma contabilidade'),
})

export const refreshBodySchema = z.object({
  refreshToken: z.string().min(1, 'Refresh token obrigatório').max(200),
})

export const logoutBodySchema = z.object({
  refreshToken: z.string().min(1, 'Refresh token obrigatório').max(200),
})

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Senha atual obrigatória').max(1000, 'Senha muito longa'),
  newPassword: newPasswordSchema,
  // The session in use (of the web or of the app): kept when the other ones are ended
  keepRefreshToken: z.string().min(1).max(200).optional(),
})

export const updateProfileSchema = z.object({
  name: z.string().trim().min(2, 'Nome deve ter no mínimo 2 caracteres').max(200, 'Nome muito longo').optional(),
  // Empty or null: removes it
  phone: z.string().trim().max(40, 'Telefone muito longo').nullable().optional(),
})

export const APP_VERSION = /^\d+\.\d+\.\d+$/
const appVersion = z.string().max(20).regex(APP_VERSION, 'Versão inválida')
const platform = z.enum(['IOS', 'ANDROID'], { errorMap: () => ({ message: 'Sistema do celular inválido' }) })
const device = z.object({ platform, model: z.string().trim().min(1, 'Informe o modelo do celular').max(100), appVersion })

export const appLoginSchema = loginBodySchema.pick({ email: true, password: true }).extend({ device })
export const appEnterOfficeSchema = enterOfficeSchema.extend({ device })
export const appRefreshSchema = z.object({ refreshToken: z.string().min(1, 'Refresh token obrigatório').max(200), appVersion })
// The phone and every session it holds: the notices go to these and to no other session with the same token
export const appPushSchema = z.object({
  pushToken: z.string().max(200).regex(PUSH_TOKEN, 'Token de notificação inválido').nullable(),
  refreshTokens: z.array(z.string().min(1).max(200)).min(1).max(20, 'Contabilidades demais no mesmo celular'),
})
export const appVersionQuerySchema = z.object({ platform, version: appVersion })

export type AppDevice = z.infer<typeof device>
export type AppVersionQuery = z.infer<typeof appVersionQuerySchema>
export type LoginBody = z.infer<typeof loginBodySchema>
export type RefreshBody = z.infer<typeof refreshBodySchema>
export type LogoutBody = z.infer<typeof logoutBodySchema>
export type ChangePasswordBody = z.infer<typeof changePasswordSchema>
export type UpdateProfileBody = z.infer<typeof updateProfileSchema>
