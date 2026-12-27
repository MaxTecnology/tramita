import jwt from 'jsonwebtoken'
import type { Role } from '@/modules/auth/auth.types'

export interface JwtPayload {
  sub: string
  role: Role
  organizationId: string | null
  // Issue time in milliseconds (iat has whole seconds): a token issued right after a password change, in
  // the same second, must not fall before the cutoff. Absent in tokens issued before it existed.
  iatMs?: number
  iat?: number
  exp?: number
}

// Aceita dois formatos para acomodar plataformas de deploy cujo gerador de
// .env desfaz o escape "\n" dentro de aspas duplas (ex: Dokploy), quebrando
// o formato antigo de uma linha com "\n" literal:
//   1. PEM já decodificado (linhas reais, ou uma linha com "\n" literal)
//   2. PEM inteiro codificado em base64 (sem nenhuma quebra/escape em jogo)
function decodeKey(raw: string): string {
  const value = raw.trim()
  if (value.startsWith('-----BEGIN')) return value.replace(/\\n/g, '\n')
  return Buffer.from(value, 'base64').toString('utf8')
}

export function privateKey(): string {
  return decodeKey(process.env.JWT_PRIVATE_KEY ?? '')
}

function publicKey(): string {
  return decodeKey(process.env.JWT_PUBLIC_KEY ?? '')
}

// How long an access token lives (the cutoff of ended sessions must outlive it: auth.service)
export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60

// issuedAtMs: the moment before the person was read from the database. Sessions ended between that read and
// this signature then have a later cutoff, and refuse the token.
export function generateAccessToken(payload: Omit<JwtPayload, 'iat' | 'exp' | 'iatMs'>, issuedAtMs = Date.now()): string {
  return jwt.sign({ ...payload, iatMs: issuedAtMs }, privateKey(), { algorithm: 'RS256', expiresIn: ACCESS_TOKEN_TTL_SECONDS })
}

// Tokens issued before iatMs existed fall back to iat (whole seconds, rounded down: never later)
export const tokenIssuedAtMs = (payload: Pick<JwtPayload, 'iat' | 'iatMs'>): number => payload.iatMs ?? (payload.iat ?? 0) * 1000

export function verifyAccessToken(token: string): JwtPayload {
  return jwt.verify(token, publicKey(), { algorithms: ['RS256'] }) as JwtPayload
}
