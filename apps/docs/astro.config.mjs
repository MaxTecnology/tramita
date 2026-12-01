import { defineConfig } from 'astro/config'
import starlight from '@astrojs/starlight'

// Help of the Tramita at docs.tramita.autohubs.com.br: one guide per audience (office, client portal)
export default defineConfig({
  site: 'https://docs.tramita.autohubs.com.br',
  integrations: [
    starlight({
      title: 'Ajuda do Tramita',
      defaultLocale: 'root',
      locales: { root: { label: 'Português', lang: 'pt-BR' } },
      logo: { light: './src/assets/logo-claro.svg', dark: './src/assets/logo-escuro.svg', replacesTitle: true },
      favicon: '/favicon.svg',
      customCss: ['@fontsource-variable/inter', '@fontsource-variable/plus-jakarta-sans', './src/styles/marca.css'],
      social: [{ icon: 'external', label: 'Entrar no Tramita', href: 'https://app.tramita.autohubs.com.br/login' }],
      lastUpdated: false,
      pagination: true,
      sidebar: [
        { label: 'Começo', items: [
          { label: 'O que é o Tramita', slug: 'index' },
          { label: 'Perfis e o que cada um vê', slug: 'comeco/perfis' },
          { label: 'Implantação passo a passo', slug: 'comeco/implantacao' },
        ] },
        { label: 'Escritório', items: [{ autogenerate: { directory: 'escritorio' } }] },
        { label: 'Configurações', items: [{ autogenerate: { directory: 'configuracoes' } }] },
        { label: 'Portal do cliente', items: [{ autogenerate: { directory: 'portal' } }] },
        { label: 'Dúvidas comuns', items: [{ autogenerate: { directory: 'duvidas' } }] },
      ],
    }),
  ],
})
