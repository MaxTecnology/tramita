import { logger } from '@/lib/logger'
import { isEncryptionKey } from '@/lib/encryption'

type Role = 'api' | 'worker'

// Without these nothing works: the process refuses to start in production instead of starting "green"
// and failing every request (a missing JWT key used to surface only at the first login)
const REQUIRED: Record<Role, string[]> = {
  api: ['DATABASE_URL', 'REDIS_URL', 'JWT_PRIVATE_KEY', 'JWT_PUBLIC_KEY'],
  worker: ['DATABASE_URL', 'REDIS_URL'],
}

// Without these one integration fails (files, e-mail, billing, WhatsApp token) and the rest keeps working: logged
const EXPECTED: Record<Role, string[]> = {
  api: ['B2_KEY_ID', 'B2_APP_KEY', 'B2_BUCKET_NAME', 'B2_ENDPOINT', 'RESEND_API_KEY', 'ASAAS_API_KEY', 'ASAAS_WEBHOOK_SECRET', 'ENCRYPTION_KEY'],
  worker: ['B2_KEY_ID', 'B2_APP_KEY', 'B2_BUCKET_NAME', 'B2_ENDPOINT', 'RESEND_API_KEY', 'ASAAS_API_KEY', 'ENCRYPTION_KEY'],
}

export function checkEnv(role: Role, env: Record<string, string | undefined>): { missing: string[]; warnings: string[] } {
  const absent = (name: string) => !env[name]?.trim()
  return { missing: REQUIRED[role].filter(absent), warnings: EXPECTED[role].filter((name) => absent(name) || (name === 'ENCRYPTION_KEY' && !isEncryptionKey(env[name] ?? ''))) }
}

// Only names are logged, never values
export function assertEnv(role: Role, env: Record<string, string | undefined> = process.env): void {
  const { missing, warnings } = checkEnv(role, env)
  if (warnings.length > 0) logger.warn({ role, variables: warnings }, 'environment variables missing or invalid: the integrations that use them will fail')
  if (missing.length > 0 && env.NODE_ENV === 'production') {
    logger.fatal({ role, variables: missing }, 'required environment variables missing')
    throw new Error(`Variáveis de ambiente obrigatórias ausentes: ${missing.join(', ')}`)
  }
}
