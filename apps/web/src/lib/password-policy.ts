// The password rules, same as the API (apps/api/src/lib/password-policy.ts): the page shows each
// one lighting up while the person types, and only sends a password that meets all of them.
export const MIN_PASSWORD_LENGTH = 8

export type PasswordRule = 'length' | 'letter' | 'digit' | 'special'
export interface PasswordCheck {
  key: PasswordRule
  label: string
  met: boolean
  // Characters typed against the minimum ("5/8"), only for the length rule
  progress?: string
}

export function passwordChecks(password: string): PasswordCheck[] {
  const length = [...password].length
  return [
    { key: 'length', label: `Pelo menos ${MIN_PASSWORD_LENGTH} caracteres`, met: length >= MIN_PASSWORD_LENGTH, progress: `${length}/${MIN_PASSWORD_LENGTH}` },
    { key: 'letter', label: 'Uma letra', met: /\p{L}/u.test(password) },
    { key: 'digit', label: 'Um número', met: /\d/.test(password) },
    { key: 'special', label: 'Um caractere especial (como ! @ # $ %)', met: /[^\p{L}\d\s]/u.test(password) },
  ]
}

// bcrypt (on the API) only uses the first 72 bytes: longer is refused there
export const MAX_PASSWORD_BYTES = 72
export const passwordTooLong = (password: string) => new TextEncoder().encode(password).length > MAX_PASSWORD_BYTES

export function passwordOk(password: string): boolean {
  return passwordChecks(password).every((c) => c.met) && !passwordTooLong(password)
}
