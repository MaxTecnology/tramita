/// <reference types="vitest" />
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { resolve } from 'node:path'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { port: 5173 },
  resolve: {
    alias: { '@': resolve(__dirname, 'src') },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    // The screens read "today" from the browser, assumed in Brasília (lib/dates.ts); the CI runs in UTC
    env: { TZ: 'America/Sao_Paulo' },
    // Forms filled key by key take 1-2 s alone and passed the default 5 s on a busy machine
    testTimeout: 15_000,
    exclude: ['**/node_modules/**', '**/e2e/**'],
  },
})
