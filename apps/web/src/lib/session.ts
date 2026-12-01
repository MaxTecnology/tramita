// What the login (and creating a password by link) answers: kept for the next requests
export interface SessionResponse {
  accessToken: string
  refreshToken: string
  user: { id: string; name: string; role: string; organizationId: string | null; orgName?: string | null }
}

export function saveSession(data: SessionResponse): void {
  localStorage.setItem('accessToken', data.accessToken)
  localStorage.setItem('refreshToken', data.refreshToken)
  localStorage.setItem('user', JSON.stringify(data.user))
}
