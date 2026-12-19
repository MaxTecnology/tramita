import type { FastifyRequest, FastifyReply } from 'fastify'
import { verifyAccessToken, type JwtPayload } from '@/lib/jwt'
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
  // Tokens issued before iatMs existed fall back to iat (whole seconds, rounded down: never later)
  const issuedAt = payload.iatMs ?? (payload.iat ?? 0) * 1000
  if (await sessionsEndedSince(payload.sub, issuedAt)) throw new AppError(401, 'Token inválido ou expirado')
  request.user = payload
}
