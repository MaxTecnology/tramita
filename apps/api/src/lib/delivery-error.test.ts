import { describe, expect, it } from 'vitest'
import { AxiosError } from 'axios'
import { classifyDeliveryFailure, ProviderError } from './delivery-error'

describe('classifyDeliveryFailure', () => {
  it.each([
    ['answered in time by nobody', new Error('E-mail: o provedor não respondeu em 15 s'), 'retry'],
    ['server error', new ProviderError('x', 'application_error', 500), 'retry'],
    ['rate limit', new ProviderError('x', 'rate_limit_exceeded', 429), 'retry'],
    ['same key still being processed', new ProviderError('x', 'concurrent_idempotent_requests', 409), 'retry'],
    ['same key, other content', new ProviderError('x', 'invalid_idempotent_request', 409), 'unconfirmed'],
    ['invalid address', new ProviderError('x', 'validation_error', 422), 'final'],
    ['no status given', new ProviderError('x', 'application_error', null), 'retry'],
  ])('e-mail, %s', (_case, err, expected) => { expect(classifyDeliveryFailure(err, 'EMAIL')).toBe(expected) })

  it.each([
    ['ECONNREFUSED', 'retry'], ['ENOTFOUND', 'retry'], ['EAI_AGAIN', 'retry'],
    ['ECONNABORTED', 'unconfirmed'], ['ECONNRESET', 'unconfirmed'], ['ETIMEDOUT', 'unconfirmed'],
  ])('WhatsApp with no answer, %s: %s', (code, expected) => {
    expect(classifyDeliveryFailure(new AxiosError('x', code), 'WHATSAPP')).toBe(expected)
  })
})
