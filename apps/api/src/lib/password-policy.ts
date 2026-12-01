import { z } from 'zod'

// Rule for every new password (invite link, reset, change in the profile, portal password set by
// the office, office signup). Existing passwords keep working: the rule applies when one is set.
// The web shows the same rules live (apps/web/src/lib/password-policy.ts) — keep both in step.
const RULES: { test: (s: string) => boolean; message: string }[] = [
  { test: (s) => [...s].length >= 8, message: 'Use pelo menos 8 caracteres' },
  { test: (s) => /\p{L}/u.test(s), message: 'Use pelo menos uma letra' },
  { test: (s) => /\d/.test(s), message: 'Use pelo menos um número' },
  { test: (s) => /[^\p{L}\d\s]/u.test(s), message: 'Use pelo menos um caractere especial (como ! @ # $ %)' },
]

export function passwordProblems(password: string): string[] {
  return RULES.filter((r) => !r.test(password)).map((r) => r.message)
}

// bcrypt only looks at the first 72 bytes: a longer password would be cut without anyone noticing
export const MAX_PASSWORD_BYTES = 72

export const newPasswordSchema = z.string().superRefine((value, ctx) => {
  if (Buffer.byteLength(value, 'utf8') > MAX_PASSWORD_BYTES) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Senha muito longa (máximo 72 caracteres)' })
    return
  }
  const [first] = passwordProblems(value)
  if (first) ctx.addIssue({ code: z.ZodIssueCode.custom, message: first })
})
