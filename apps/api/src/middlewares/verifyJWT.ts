import type { FastifyRequest, FastifyReply } from 'fastify'
import { tokenIssuedAtMs, verifyAccessToken, type JwtPayload } from '@/lib/jwt'
import { AppError } from '@/errors/AppError'
import { sessionsEndedSince } from '@/modules/auth/auth.service'

export async function verifyJWT(request: FastifyRequest, _reply: FastifyReply) {
  const auth = request.headers.authorization
  if (!auth?.startsWith('Bearer ')) {
    throw new AppError(401, 'Token não fornecido')
  }
  let payload: JwtPayload
  try {
    payload = verifyAccessToken(auth.slice(7))
  } catch {
    throw new AppError(401, 'Token inválido ou expirado')
  }
  // Sessions ended after this token was issued (new password, deactivation, new role or e-mail): it
  // stops now instead of living out its 15 minutes. The web renews with its refresh token, if kept.
  if (await sessionsEndedSince(payload.sub, tokenIssuedAtMs(payload))) throw new AppError(401, 'Token inválido ou expirado')
  request.user = payload
}
