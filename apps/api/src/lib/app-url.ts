// Address of the web app (login, office, client portal): links in e-mails and WhatsApp.
// Set APP_URL in each environment.
const DEFAULT_APP_URL = 'https://tramita.autohubs.com.br'
// Where the app lived until 2026-12-26. Turned off, with no redirect: tabs opened before still call the API from it
const FORMER_APP_URL = 'https://app.tramita.autohubs.com.br'

export function appUrl(): string {
  return (process.env.APP_URL || DEFAULT_APP_URL).replace(/\/+$/, '')
}

// The browser origins the API answers in production
export function appOrigins(): string[] {
  return [...new Set([appUrl(), DEFAULT_APP_URL, FORMER_APP_URL])]
}
