export type Role = 'MASTER' | 'ORG_ADMIN' | 'ORG_MANAGER' | 'ORG_MEMBER' | 'CLIENT'

export interface AuthUser {
  id: string
  name: string
  role: Role
  organizationId: string | null
  orgName: string | null
}

export interface LoginResponse {
  accessToken: string
  refreshToken: string
  user: AuthUser
}

// The app renews its refresh token too, each time
export type AppTokens = Pick<LoginResponse, 'accessToken' | 'refreshToken'>

// More than one access under the same e-mail and password: the person picks one
export interface OfficeChoice {
  choiceToken: string
  accounts: Pick<AuthUser, 'id' | 'role' | 'orgName'>[]
}
