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

## Ver no emulador do Android

Serve para telas, tamanhos e navegação. Push, bateria e câmera de verdade pedem um celular.

1. O emulador roda no Windows (Android Studio, `emulator.exe -avd <nome>`); o `adb.exe` do Windows atende também quem está no WSL.
2. Depois que o Android terminar de ligar: `adb reverse tcp:8081 tcp:8081` e o mesmo para a porta da API. Feito antes, se perde.
3. Compilar só para o emulador: `pnpm exec expo prebuild -p android --no-install` e, em `android/`, `./gradlew :app:assembleDebug -PreactNativeArchitectures=x86_64`. Só repete quando muda configuração nativa (`app.config.ts`, dependência com código nativo).
4. Metro sem `CI=1`: com ele, serve código antigo. Ao terminar, `git checkout tsconfig.json`, que o Expo reescreve.

O que conferir ao mexer em tela, porque os testes não mostram: tema claro e escuro (relógio e bateria legíveis), tela de
720x1280 com letra em 1.3, navegação por três botões (nada atrás deles) e teclado aberto (o campo e o botão de enviar à vista).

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
