import type { FastifyInstance } from 'fastify'
import { AppError } from '@/errors/AppError'
import { login, refreshSession, logout, changePassword, getMyProfile, updateMyProfile } from '@/modules/auth/auth.service'
import { enterOffice, loginOrChoose } from '@/modules/auth/login-choice.service'
import { signInRateLimit } from '@/plugins/rate-limit'
import { verifyJWT } from '@/middlewares/verifyJWT'
import {
  loginBodySchema,
  enterOfficeSchema,
  refreshBodySchema,
  logoutBodySchema,
  changePasswordSchema,
  updateProfileSchema,
} from '@/modules/auth/auth.schema'

export async function authRoutes(app: FastifyInstance) {
  const perAddress = { config: { rateLimit: signInRateLimit() } }

  app.post('/login', perAddress, async (request, reply) => {
    const result = loginBodySchema.safeParse(request.body)
    if (!result.success) {
      throw new AppError(400, result.error.errors[0].message)
    }
    const { email, password, chooseOffice } = result.data
    const data = await (chooseOffice ? loginOrChoose(email, password) : login(email, password))
    return reply.status(200).send(data)
  })

  app.post('/login/office', perAddress, async (request, reply) => {
    const result = enterOfficeSchema.safeParse(request.body)
    if (!result.success) {
      throw new AppError(400, result.error.errors[0].message)
    }
    return reply.status(200).send(await enterOffice(result.data.choiceToken, result.data.accountId))
  })

  app.post('/refresh', async (request, reply) => {
    const result = refreshBodySchema.safeParse(request.body)
    if (!result.success) {
      throw new AppError(400, result.error.errors[0].message)
    }
    const data = await refreshSession(result.data.refreshToken)
    return reply.status(200).send(data)
  })

  app.post('/logout', async (request, reply) => {
    const result = logoutBodySchema.safeParse(request.body)
    if (!result.success) {
      throw new AppError(400, result.error.errors[0].message)
    }
    await logout(result.data.refreshToken)
    return reply.status(204).send()
  })

  app.post('/change-password', { preHandler: verifyJWT }, async (request, reply) => {
    const result = changePasswordSchema.safeParse(request.body)
    if (!result.success) throw new AppError(400, result.error.errors[0].message)
    await changePassword(request.user.sub, request.user.role, result.data.currentPassword, result.data.newPassword, result.data.keepRefreshToken)
    return reply.status(204).send()
  })

  app.get('/me', { preHandler: verifyJWT }, async (request, reply) => {
    return reply.send(await getMyProfile(request.user.sub, request.user.role))
  })

  app.patch('/me', { preHandler: verifyJWT }, async (request, reply) => {
    const result = updateProfileSchema.safeParse(request.body)
    if (!result.success) throw new AppError(400, result.error.errors[0].message)
    return reply.send(await updateMyProfile(request.user.sub, request.user.role, result.data))
  })
}
