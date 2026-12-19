// The rule for every new password, in one place for the API (which refuses) and the web (which shows
// each rule lighting up while the person types). Existing passwords keep working: it applies when one
// is set.
export const MIN_PASSWORD_LENGTH = 8

// bcrypt (on the API) only looks at the first 72 bytes: a longer password would be cut without anyone
// noticing, so it is refused
export const MAX_PASSWORD_BYTES = 72

// `label` is the checklist line on the web; `message` is the API's refusal
export const PASSWORD_RULES = [
  {
    key: 'length',
    label: `Pelo menos ${MIN_PASSWORD_LENGTH} caracteres`,
    message: `Use pelo menos ${MIN_PASSWORD_LENGTH} caracteres`,
    // Characters, not UTF-16 units: an emoji counts once
    test: (s) => [...s].length >= MIN_PASSWORD_LENGTH,
  },
  { key: 'letter', label: 'Uma letra', message: 'Use pelo menos uma letra', test: (s) => /\p{L}/u.test(s) },
  { key: 'digit', label: 'Um número', message: 'Use pelo menos um número', test: (s) => /\d/.test(s) },
  {
    key: 'special',
    label: 'Um caractere especial (como ! @ # $ %)',
    message: 'Use pelo menos um caractere especial (como ! @ # $ %)',
    test: (s) => /[^\p{L}\d\s]/u.test(s),
  },
]

export function passwordProblems(password) {
  return PASSWORD_RULES.filter((r) => !r.test(password)).map((r) => r.message)
}

export function passwordTooLong(password) {
  return new TextEncoder().encode(password).length > MAX_PASSWORD_BYTES
}
