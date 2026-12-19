import { z } from 'zod'
import { MAX_PASSWORD_BYTES, passwordProblems, passwordTooLong } from '@tramita/shared/password-policy'

// The rule lives in @tramita/shared (the web shows the same rules live); here it becomes the Zod check
// every route that sets a password uses (invite link, reset, profile, password set by the office,
// office signup)
export { MAX_PASSWORD_BYTES, passwordProblems }

export const newPasswordSchema = z.string().superRefine((value, ctx) => {
  if (passwordTooLong(value)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Senha muito longa (máximo ${MAX_PASSWORD_BYTES} caracteres)` })
    return
  }
  const [first] = passwordProblems(value)
  if (first) ctx.addIssue({ code: z.ZodIssueCode.custom, message: first })
})
