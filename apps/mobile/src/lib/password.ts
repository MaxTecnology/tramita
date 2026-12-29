// A copy of packages/shared/src/password-policy.js, which the API and the portal use: this app is outside the workspace.
// The test compares the two
const MIN_LENGTH = 8
// The API looks at no more than this
const MAX_BYTES = 72

export const PASSWORD_RULES: { label: string; test: (password: string) => boolean }[] = [
  { label: `Pelo menos ${MIN_LENGTH} caracteres`, test: (p) => [...p].length >= MIN_LENGTH },
  { label: 'Uma letra', test: (p) => /\p{L}/u.test(p) },
  { label: 'Um número', test: (p) => /\d/.test(p) },
  { label: 'Um caractere especial (como ! @ # $ %)', test: (p) => /[^\p{L}\d\s]/u.test(p) },
]
export const passwordTooLong = (password: string) => new TextEncoder().encode(password).length > MAX_BYTES
export const passwordOk = (password: string) => PASSWORD_RULES.every((r) => r.test(password)) && !passwordTooLong(password)
