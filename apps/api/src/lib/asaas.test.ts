import { describe, it, expect } from 'vitest'
import { asaasHttp } from '@/lib/asaas'

describe('asaas http client', () => {
  it('gives up after 15 s: a slow Asaas never holds an API request open', () => {
    expect(asaasHttp.defaults.timeout).toBe(15_000)
  })
})
