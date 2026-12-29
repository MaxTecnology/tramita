import type { FastifyInstance } from 'fastify'
import type { z } from 'zod'
import { AppError } from '@/errors/AppError'
import { login, refreshSession, logout, changePassword, getMyProfile, updateMyProfile } from '@/modules/auth/auth.service'
import { enterOffice, loginOrChoose } from '@/modules/auth/login-choice.service'
import { appEnterOffice, appLogin, appLogout, checkAppVersion, refreshAppSession, setAppPush } from '@/modules/auth/app-session.service'
import { signInRateLimit } from '@/plugins/rate-limit'
import { verifyJWT } from '@/middlewares/verifyJWT'
import {
  loginBodySchema,
  enterOfficeSchema,
  refreshBodySchema,
  logoutBodySchema,
  changePasswordSchema,
  updateProfileSchema,
  appLoginSchema,
  appEnterOfficeSchema,
  appPushSchema, appRefreshSchema,
  appVersionQuerySchema,
} from '@/modules/auth/auth.schema'

// 400 with the first problem found
function parsed<T extends z.ZodTypeAny>(schema: T, input: unknown): z.output<T> {
  const result = schema.safeParse(input)
  if (!result.success) throw new AppError(400, result.error.errors[0].message)
  return result.data
}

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

  // The app of the client (iPhone and Android): its own session, 90 days since the last use
  app.post('/app/login', perAddress, async (request, reply) => {
    const { email, password, device } = parsed(appLoginSchema, request.body)
    return reply.send(await appLogin(email, password, device))
  })

  app.post('/app/login/office', perAddress, async (request, reply) => {
    const { choiceToken, accountId, device } = parsed(appEnterOfficeSchema, request.body)
    return reply.send(await appEnterOffice(choiceToken, accountId, device))
  })

  app.post('/app/refresh', async (request, reply) => {
    const { refreshToken, appVersion } = parsed(appRefreshSchema, request.body)
    return reply.send(await refreshAppSession(refreshToken, appVersion))
  })

  app.post('/app/logout', async (request, reply) => {
    await appLogout(parsed(logoutBodySchema, request.body).refreshToken)
    return reply.status(204).send()
  })

  app.put('/app/push', async (request, reply) => {
    const { refreshTokens, pushToken } = parsed(appPushSchema, request.body)
    await setAppPush(refreshTokens, pushToken)
    return reply.status(204).send()
  })

  app.get('/app/version', async (request, reply) => {
    return reply.send(checkAppVersion(parsed(appVersionQuerySchema, request.query)))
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
