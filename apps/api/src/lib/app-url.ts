// Address of the web app (login, office, client portal): links in e-mails and WhatsApp and the only
// browser origin the API answers in production. Set APP_URL in each environment.
const DEFAULT_APP_URL = 'https://app.tramita.autohubs.com.br'

export function appUrl(): string {
  return (process.env.APP_URL || DEFAULT_APP_URL).replace(/\/+$/, '')
}
