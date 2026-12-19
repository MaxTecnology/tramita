import { MAX_PASSWORD_BYTES, MIN_PASSWORD_LENGTH, PASSWORD_RULES, passwordTooLong, type PasswordRuleKey } from '@tramita/shared/password-policy'

// The rule lives in @tramita/shared, the same the API applies: the page shows each one lighting up
// while the person types, and only sends a password that meets all of them.
export { MAX_PASSWORD_BYTES, MIN_PASSWORD_LENGTH, passwordTooLong }

export type PasswordRule = PasswordRuleKey
export interface PasswordCheck {
  key: PasswordRule
  label: string
  met: boolean
  // Characters typed against the minimum ("5/8"), only for the length rule
  progress?: string
}

export function passwordChecks(password: string): PasswordCheck[] {
  return PASSWORD_RULES.map((rule) => ({
    key: rule.key,
    label: rule.label,
    met: rule.test(password),
    ...(rule.key === 'length' ? { progress: `${[...password].length}/${MIN_PASSWORD_LENGTH}` } : {}),
  }))
}

export function passwordOk(password: string): boolean {
  return passwordChecks(password).every((c) => c.met) && !passwordTooLong(password)
}
