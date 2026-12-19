import { api } from '@/lib/api'
import { isSessionRefused, redirectToLogin, refreshAccessToken } from '@/lib/auth-refresh'

// A new password ends the person's other sessions in the API; the one in use is sent to be kept. The
// access token issued before the change stops working there, so a new one is taken right away. The API
// down for a moment is not an error of the change (the next request renews again); a refused session
// goes to the login.
export async function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  const keepRefreshToken = localStorage.getItem('refreshToken')
  await api.post('/auth/change-password', { currentPassword, newPassword, ...(keepRefreshToken ? { keepRefreshToken } : {}) })
  if (!keepRefreshToken) return
  await refreshAccessToken().catch((err: unknown) => {
    if (isSessionRefused(err)) redirectToLogin()
  })
}
