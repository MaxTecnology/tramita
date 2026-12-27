# Aplicativo do cliente (iPhone e Android)

**Estado:** desenho aprovado pelo Max em 2026-12-27; plano aguardando o ok dele. **Branch:** `feat/aplicativo`.
**Desenho:** Claude Design "Tramita: aplicativo do cliente", página "Aplicativo".

## Objetivo

O cliente final faz no celular tudo o que faz no portal e recebe push. Um aplicativo só, "Tramita", em cada loja;
dentro dele aparece o logo da contabilidade. Usuário do escritório não entra pelo aplicativo.

## Decisões já tomadas

- React Native + Expo, em `apps/mobile`, no mesmo monorepo. Consome a API atual; regra de negócio continua na API.
- Push é obrigatório no iPhone. O texto não traz valores nem o nome do documento.
- Cada contabilidade é um acesso separado; "Minhas contabilidades" troca com um toque.
- Contabilidade encerrada continua abrindo o histórico, só leitura.
- E-mail é a reserva de quem não recebe push. WhatsApp fica como está.
- Avisos: uma chave geral por celular; os assuntos são só informativos.

## O que o código de hoje não atende

| Hoje | Precisa |
|---|---|
| A sessão vence 7 dias depois do login, mesmo em uso (`REFRESH_TTL_SECONDS`) | Sessão do aplicativo que não derruba quem usa |
| Mesmo e-mail e senha em dois escritórios entram só no primeiro (`tryLogin`) | Perguntar em qual entrar |
| Sino e e-mail são caminhos separados; não há push | Push a partir do sino, com e-mail de reserva |
| Não existe lembrete de guia ou documento perto do vencimento | Rotina diária que avisa o cliente |
| Cliente ou acesso desativado perde tudo (`getClientAccessScope`) | Histórico só leitura |

## Etapas

Cada etapa termina com testes, revisão e commit. As etapas 1 a 4 são da API e sobem antes do aplicativo, sem mudar o
que os clientes usam hoje.

### 1. Entrar em mais de uma contabilidade
- [ ] `POST /auth/login` ganha `chooseOffice` (opcional). Com ele, se mais de um acesso conferir, responde a lista de
      contabilidades e um código de uso único, curto, guardado no Redis; `POST /auth/login/office` troca o código pela sessão.
- [ ] Sem o campo, nada muda (tela antiga aberta no navegador continua entrando).
- [ ] Portal web usa a mesma escolha. Resolve o item do `tech-debt.md`.
- [ ] Testes: senha que confere só em um, acesso desativado, código usado duas vezes ou vencido, limite de tentativas.

### 2. Sessão do aplicativo
- [ ] Tabela `client_devices`: pessoa, escritório, plataforma, modelo, token de push, sessão, último uso, desligado em.
- [ ] Sessão de 90 dias renovada pelo uso, com troca do refresh token a cada renovação; token antigo reapresentado
      encerra a sessão, com tolerância curta para resposta perdida na rede.
- [ ] Vale só para `CLIENT`. Senha nova, desativação e troca de e-mail continuam encerrando tudo na hora.
- [ ] No celular o token fica no cofre do sistema (`expo-secure-store`); a biometria só abre o aplicativo.
- [ ] Revisão: `security-auditor` e `db-migration-checker`.

### 3. Push
- [ ] Registrar e desligar o aparelho (`/portal/devices`); sair do aplicativo desliga.
- [ ] Todo aviso do sino para o cliente gera push, gravado no banco junto com o aviso e enviado pelo worker: Redis fora
      do ar não perde aviso.
- [ ] Texto fixo por tipo, sem valor nem nome de documento; o toque abre o item na contabilidade certa.
- [ ] Conferir os recibos do Expo; `DeviceNotRegistered` desliga o aparelho.
- [ ] E-mail de reserva: com aparelho ativo e push aceito, o e-mail do mesmo assunto não sai; se o recibo falhar, sai.
- [ ] `EXPO_ACCESS_TOKEN` só em variável de ambiente; sem ela o push fica desligado e o e-mail segue normal.

### 4. Lembretes e contabilidade encerrada
- [ ] Rotina diária: guia não paga e documento a enviar que vencem no dia seguinte. Uma vez por item, no sino e no push.
- [ ] Histórico só leitura para acesso encerrado, sem afrouxar o acesso atual: escopo próprio de leitura e recusa em
      toda rota que grava. Revisão do `security-auditor`.

### 5. Base do aplicativo
- [ ] `apps/mobile` com Expo, TypeScript strict e navegação; tema claro e escuro com as cores do desenho.
- [ ] Entrar, escolher contabilidade, esqueci minha senha, minhas contabilidades, biometria.
- [ ] O `pnpm install` dos builds de API, web e ajuda não pode passar a baixar o aplicativo.
- [ ] Android rodando no emulador; CI com typecheck e testes do aplicativo.

### 6. Telas
- [ ] Início, Documentos, guia, marcar como paga e desfazer, pedir guia atualizada.
- [ ] Enviar (câmera e arquivo), nada a enviar, remover; aprovar e pedir ajuste.
- [ ] Conversas; processos e tarefa com as quatro abas; solicitações e pedido novo.
- [ ] Notificações, avisos, meus dados, trocar senha, aparência.
- [ ] Troca de empresa para quem tem mais de uma na mesma contabilidade (falta desenhar).
- [ ] Conferir contra a lista de recursos do portal: nada fica de fora. Sem internet, a tela avisa e não perde o que foi digitado.

### 7. Testar em aparelho e publicar
- [ ] Android: emulador e celular. iPhone: build na nuvem do Expo instalado em iPhone de verdade.
- [ ] Teste com a TechBR por TestFlight e teste fechado do Google Play.
- [ ] Ficha das lojas, política de privacidade, conta de demonstração com dados fictícios para a revisão.
- [ ] Guia de ajuda e `docs/novidades/` para o Max repassar.

## Fica para depois da primeira versão
- Compartilhar o comprovante do aplicativo do banco direto para o Tramita: no iPhone exige uma extensão própria.
- Filtros e busca nas notificações.

## O que depende do Max
- Contas da Apple e do Google Play em nome da empresa; conta do Expo e projeto do Firebase (push do Android).
- Um iPhone para testar.
- Política de privacidade publicada.
