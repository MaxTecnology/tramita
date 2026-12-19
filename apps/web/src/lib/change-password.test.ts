import { afterEach, expect, it, vi } from 'vitest'
import { api } from '@/lib/api'
import * as authRefresh from './auth-refresh'
import { changePassword } from './change-password'

afterEach(() => { vi.restoreAllMocks(); localStorage.clear() })

it('keeps the session in use (the API ends the other ones)', async () => {
  localStorage.setItem('refreshToken', '0b7c1f0e-8a5e-4a52-9a37-5f0c6b1f2d11')
  const post = vi.spyOn(api, 'post').mockResolvedValue({ data: null })
  await changePassword('Atual@123', 'Nova@12345')
  expect(post).toHaveBeenCalledWith('/auth/change-password', {
    currentPassword: 'Atual@123', newPassword: 'Nova@12345', keepRefreshToken: '0b7c1f0e-8a5e-4a52-9a37-5f0c6b1f2d11',
  })
})

it('without a stored session it only changes the password', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue({ data: null })
  await changePassword('Atual@123', 'Nova@12345')
  expect(post).toHaveBeenCalledWith('/auth/change-password', { currentPassword: 'Atual@123', newPassword: 'Nova@12345' })
})

it('after the change, takes a new access token at once (the API refuses the one issued before)', async () => {
  localStorage.setItem('refreshToken', 'r-kept')
  localStorage.setItem('accessToken', 'old')
  vi.spyOn(api, 'post').mockResolvedValue({ data: null })
  const refresh = vi.spyOn(authRefresh, 'refreshAccessToken').mockImplementation(async () => {
    localStorage.setItem('accessToken', 'new')
    return 'new'
  })
  await changePassword('Atual@123', 'Nova@12345')
  expect(refresh).toHaveBeenCalledTimes(1)
  expect(localStorage.getItem('accessToken')).toBe('new')
})

it('a failed renewal after the change does not turn the change into an error', async () => {
  localStorage.setItem('refreshToken', 'r-kept')
  vi.spyOn(api, 'post').mockResolvedValue({ data: null })
  vi.spyOn(authRefresh, 'refreshAccessToken').mockRejectedValue(new Error('offline'))
  await expect(changePassword('Atual@123', 'Nova@12345')).resolves.toBeUndefined()
})

it('if the API refuses the kept session right after the change, goes to the login (no silent empty session)', async () => {
  localStorage.setItem('refreshToken', 'r-kept')
  vi.spyOn(api, 'post').mockResolvedValue({ data: null })
  vi.spyOn(authRefresh, 'refreshAccessToken').mockRejectedValue(Object.assign(new Error('401'), { response: { status: 401 } }))
  const toLogin = vi.spyOn(authRefresh, 'redirectToLogin').mockImplementation(() => undefined)
  await changePassword('Atual@123', 'Nova@12345')
  expect(toLogin).toHaveBeenCalledTimes(1)
})
