# Aplicativo do cliente

React Native + Expo SDK 58, para iPhone (iOS 16.4 ou mais novo) e Android. Só o cliente final entra; regra de negócio fica na API.
Plano e decisões: `docs/superpowers/plans/2026-12-27-aplicativo-cliente.md`.

**Lockfile próprio.** Esta pasta fica fora do workspace da raiz (`!apps/mobile` em `pnpm-workspace.yaml`): dentro dele, as
dependências do Expo entravam nas árvores da API, da web e da ajuda, que viram imagem de produção. Instale daqui de dentro.

```bash
cd apps/mobile
pnpm install
pnpm typecheck && pnpm test
pnpm exec expo install --check   # versões que o SDK espera
```

## Rodar

`EXPO_PUBLIC_API_URL` é obrigatória em desenvolvimento, para ninguém testar nos dados dos clientes sem querer. O celular não
enxerga o `localhost` do computador: use o IP da máquina na rede ou `adb reverse`.

```bash
EXPO_PUBLIC_API_URL=http://localhost:3000 pnpm android   # Android por cabo, com adb reverse tcp:3000 tcp:3000
```

Expo Go não serve (não recebe push). No iPhone, a instalação de teste vem do EAS e depende da conta paga da Apple.

## Notificações

Duas variáveis na hora de gerar o pacote, nenhuma secreta: `EAS_PROJECT_ID` (projeto na conta do Expo; sem ela o aplicativo esconde
tudo sobre notificações) e `GOOGLE_SERVICES_JSON` (caminho do `google-services.json` do Firebase, para o Android receber).
O envio fica na API: `docs/OPERACAO.md`, `EXPO_ACCESS_TOKEN`.

## Como está organizado

| Pasta | O que tem |
|---|---|
| `src/app` | Telas (Expo Router) |
| `src/lib/session.ts` | Sessões, uma por contabilidade, e a renovação |
| `src/lib/api.ts` | Uma requisição: tempo limite e mensagens de erro |
| `src/lib/vault.ts` | Cofre do celular |
| `src/lib/push.ts` | Notificações: permissão, registro do celular e o toque no aviso |
| `src/lib/lock.ts` | Biometria: só abre o aplicativo, não muda a sessão |
| `src/ui` | Cores do portal, ícones e componentes |
