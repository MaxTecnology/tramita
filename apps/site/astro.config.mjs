import { defineConfig } from 'astro/config'

// Product site: one static page at tramita.autohubs.com.br (the app lives at app.tramita, the help at docs.tramita)
export default defineConfig({
  site: 'https://tramita.autohubs.com.br',
  build: { inlineStylesheets: 'auto' },
})
