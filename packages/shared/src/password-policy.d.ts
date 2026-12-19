export declare const MIN_PASSWORD_LENGTH: number
export declare const MAX_PASSWORD_BYTES: number

export type PasswordRuleKey = 'length' | 'letter' | 'digit' | 'special'
export interface PasswordRule {
  key: PasswordRuleKey
  label: string
  message: string
  test: (password: string) => boolean
}

export declare const PASSWORD_RULES: readonly PasswordRule[]
export declare function passwordProblems(password: string): string[]
export declare function passwordTooLong(password: string): boolean
