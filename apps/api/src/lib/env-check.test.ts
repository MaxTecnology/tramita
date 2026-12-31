import { checkEnv } from './env-check'

const API_FULL = {
  DATABASE_URL: 'postgresql://x', REDIS_URL: 'redis://x', JWT_PRIVATE_KEY: 'p', JWT_PUBLIC_KEY: 'q',
  B2_KEY_ID: 'k', B2_APP_KEY: 'a', B2_BUCKET_NAME: 'b', B2_ENDPOINT: 'e', RESEND_API_KEY: 'r',
  ASAAS_API_KEY: 's', ASAAS_WEBHOOK_SECRET: 'w', ENCRYPTION_KEY: 'c'.repeat(64),
}

describe('checkEnv', () => {
  it('a complete API environment has nothing missing and nothing to warn', () => {
    expect(checkEnv('api', API_FULL)).toEqual({ missing: [], warnings: [] })
  })

  it('without the database, Redis or the JWT keys the API cannot serve anyone: missing', () => {
    expect(checkEnv('api', { ...API_FULL, REDIS_URL: '', JWT_PUBLIC_KEY: undefined }).missing).toEqual(['REDIS_URL', 'JWT_PUBLIC_KEY'])
  })

  it('the worker does not need the JWT keys nor the webhook secret of Asaas', () => {
    const { DATABASE_URL, REDIS_URL, B2_KEY_ID, B2_APP_KEY, B2_BUCKET_NAME, B2_ENDPOINT, RESEND_API_KEY, ASAAS_API_KEY, ENCRYPTION_KEY } = API_FULL
    expect(checkEnv('worker', { DATABASE_URL, REDIS_URL, B2_KEY_ID, B2_APP_KEY, B2_BUCKET_NAME, B2_ENDPOINT, RESEND_API_KEY, ASAAS_API_KEY, ENCRYPTION_KEY }))
      .toEqual({ missing: [], warnings: [] })
  })

  it('an encryption key that is not 64 hex digits cannot open or save tokens: warned as if it were missing', () => {
    for (const ENCRYPTION_KEY of ['c'.repeat(63), 'z'.repeat(64)]) {
      expect(checkEnv('worker', { ...API_FULL, ENCRYPTION_KEY }).warnings).toEqual(['ENCRYPTION_KEY'])
    }
  })

  it('a missing integration (e-mail, files, billing) is a warning: the rest of the system works', () => {
    const { RESEND_API_KEY: _r, ASAAS_WEBHOOK_SECRET: _w, ENCRYPTION_KEY: _e, ...rest } = API_FULL
    expect(checkEnv('api', rest)).toEqual({ missing: [], warnings: ['RESEND_API_KEY', 'ASAAS_WEBHOOK_SECRET', 'ENCRYPTION_KEY'] })
  })
})
