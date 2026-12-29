# Aplicativo do cliente (iPhone e Android)

**Estado:** aprovado pelo Max em 2026-12-27; etapas 1 e 2 em produção; etapa 3 com o código pronto, falta rodar em aparelho. Plano revisado contra o código e as regras das lojas no mesmo dia.
**Branch:** `feat/aplicativo`.
**Desenho:** Claude Design "Tramita: aplicativo do cliente", página "Aplicativo".

## Objetivo

O cliente final faz no celular tudo o que faz no portal e recebe push. Um aplicativo só, "Tramita", em cada loja;
dentro dele aparece o logo da contabilidade. Usuário do escritório não entra pelo aplicativo.

## Decisões já tomadas

- React Native + Expo, em `apps/mobile`, no mesmo monorepo. Regra de negócio continua na API.
- Push é obrigatório no iPhone como recurso nosso. A Apple proíbe o contrário: o aplicativo tem de funcionar para quem
  recusar o push (diretriz 4.5.4), e o texto não pode levar dado sensível.
- Cada contabilidade é um acesso separado; "Minhas contabilidades" troca com um toque.
- **E-mail e push são independentes (Max, 2026-12-27):** todo aviso ao cliente sai pelos dois; um nunca espera, substitui
  ou cancela o outro. Muita gente vai usar só o portal ou só o e-mail. WhatsApp não será o canal de todos os avisos.
- Só a pessoa desliga o push, no celular dela. As chaves do escritório valem para e-mail e WhatsApp, não para o sino nem o push.
- Avisos: uma chave geral por celular; os assuntos são só informativos.

## O que o código de hoje não atende

| Hoje | Precisa |
|---|---|
| A sessão vence 7 dias depois do login, mesmo em uso, e fica só no Redis | Sessão do aplicativo no banco, renovada pelo uso |
| Mesmo e-mail e senha em dois escritórios entram só no primeiro (`tryLogin`) | Perguntar em qual entrar |
| Tarefa recorrente nova e documento pendente saem só por e-mail/WhatsApp, sem sino | Sino e push também: é o aviso mais comum do cliente |
| Guia trocada pelo escritório não avisava no sino | Corrigido em 2026-12-27; o push sai do sino |
| Escritório corrige só o valor ou o vencimento da guia, sem trocar o arquivo: o cliente não é avisado por canal nenhum | E-mail, sino e push, junto com a etapa 1 |
| O sino é gravado depois da ação e uma falha só vai para o log | Push gravado na mesma transação do sino; falha não some calada |
| O histórico de envios (`notification_logs`) só conhece WhatsApp e e-mail | Push também fica registrado, como prova |
| Não existe lembrete de guia ou documento perto do vencimento | Rotina diária que avisa o cliente |
| Empresa desativada some para o cliente (`getClientAccessScope`) | Histórico só leitura |
| A foto do iPhone pode vir em HEIC, que a API não trata | Converter para JPEG no aplicativo antes de enviar |

## Etapas

Cada etapa termina com testes, revisão e commit. O aplicativo mínimo vem antes do push para provar cedo, em aparelho de
verdade, a parte de maior risco.

### 1. Entrar em mais de uma contabilidade (API e portal)
- [x] `POST /auth/login` ganha `chooseOffice` (opcional). Com ele, se mais de um acesso conferir, responde a lista de
      contabilidades e um código de uso único, curto, guardado no Redis; `POST /auth/login/office` troca o código pela sessão.
- [x] Sem o campo, nada muda (tela antiga aberta no navegador continua entrando).
- [x] Portal web usa a mesma escolha. Resolve o item do `tech-debt.md`.
- [x] Testes: senha que confere só em um, acesso desativado, código usado duas vezes ou vencido, limite de tentativas.
- [x] Valor ou vencimento da guia corrigido sem arquivo novo (`updateProtocolPayment`): avisar por e-mail e no sino.

### 2. Sessão do aplicativo (API)
- [x] Tabela `client_devices`: pessoa, escritório, plataforma, modelo, versão do aplicativo, token de push, número da
      sessão (o token é assinado e nunca fica no banco), último uso, desligado em. O mesmo celular tem uma linha por contabilidade.
- [x] Sessão de 90 dias renovada pelo uso, guardada no banco (Redis perdido não derruba ninguém), com troca do refresh
      token a cada renovação; token antigo reapresentado encerra a sessão. Para a resposta perdida no caminho, o
      anterior serve até o novo ser usado pela primeira vez, sem prazo: quem ficou sem sinal não é deslogado.
- [x] Vale só para `CLIENT`. Senha nova, desativação e troca de e-mail continuam encerrando tudo na hora.
- [x] Versão mínima: a API responde se o aplicativo instalado ainda serve. Versão velha continua nas mãos das pessoas
      por meses, então rota usada pelo aplicativo só muda de forma compatível.
- [x] Revisão: `security-auditor` e `db-migration-checker`.

### 3. Aplicativo mínimo
- [x] `apps/mobile` com Expo, TypeScript strict e navegação; tema claro e escuro com as cores do desenho.
- [x] Entrar, escolher contabilidade, minhas contabilidades e um Início simples. Token no cofre do sistema
      (`expo-secure-store`); a biometria só abre o aplicativo.
- [x] Uma dependência nova no `pnpm-lock.yaml` não pode entrar nas imagens de API, web e ajuda: validar os três builds.
      Dentro do workspace o Expo levava o `terser` e mais seis pacotes para as três; por isso `apps/mobile` tem lockfile
      próprio, fora do workspace da raiz.
- [x] Renovar a sessão uma vez por vez, guardar o token novo antes de usar, tempo limite bem menor que 60 s; só 401 leva
      ao login (429, 5xx e falta de internet são passageiros).
- [x] CI com typecheck, testes e geração do pacote do aplicativo.
- [x] Revisões de código e de segurança: trava que não abre se a saída falhar, gravações do cofre uma por vez, tela
      escondida na lista de aplicativos abertos (`expo-screen-capture`; no Android também impede captura de tela, só para quem
      liga a biometria), respostas da API sem cache no celular, endereço da API fixo na versão publicada.
- [x] Pacotes nativos na versão que o SDK espera: `reanimated`, `worklets`, `gesture-handler` e `react-dom` entravam por tabela
      na mais nova, e só a compilação nativa acusava. Declarados no `package.json`, com teste que confere todos.
- [ ] Rodar no Android e nos dois iPhones. Conferir no aparelho: miniatura na lista de aplicativos abertos, volta depois de
      1 minuto fora, celular sem código, reinstalação no iPhone, cache no disco depois de sair.

### 4. Push
- [x] Sobras da revisão da etapa 3, antes de tudo: teste do botão voltar com a trava ligada e do aviso quando a troca de
      contabilidade falha; trava ligada no instante em que a última sessão termina fica para quem entrar depois; lista
      corrompida com o cofre também falhando deixa o aplicativo sem abrir; aviso "Não foi possível sair" continua na trava seguinte.
- [x] Sino para guia trocada ("Documento atualizado").
- **Tarefa movida (decisão do Max, 2026-12-27):** sino e push só com a chave "Tarefa movida" ligada ou a etapa marcada para
  avisar o cliente. Excesso faria a pessoa desligar todas as notificações. Os demais avisos saem sempre.
- [x] Sino para tarefa recorrente nova (um aviso por lote), documento pendente e os demais avisos que hoje só saem por
      e-mail (tarefa criada, movida e concluída). Teste que percorre todos os avisos ao cliente e falha se um não tiver sino.
- [x] Registrar e desligar o aparelho; sair de uma contabilidade desliga só ela.
- [x] Sair sem internet: o aplicativo apaga a sessão do celular, mas a API não fica sabendo. O aviso de saída precisa ficar
      guardado e ser reenviado, ou o push continuaria chegando a quem saiu.
- [x] Só recebe push o aparelho com `endedAt` vazio, `expiresAt` no futuro, pessoa ativa e `sessionVersion` igual ao da
      pessoa: senha nova e desativação não limpam a linha na hora. O mesmo `pushToken` em mais de uma linha não pode
      avisar em dobro nem avisar quem usava o celular antes. Teste dos dois casos.
- [x] Push gravado com o sino e enviado pelo worker; registro em `notification_logs` com o canal `PUSH`.
- [x] Texto fixo por tipo, sem valor nem nome de documento; o toque abre a contabilidade certa.
- [x] O toque abre o item (só caminhos `/portal/` que o aplicativo conhece; o resto abre o Início).
- [ ] Envio real a um iPhone e a um Android: depende da conta do Expo (`EAS_PROJECT_ID`, `EXPO_ACCESS_TOKEN`, Enhanced
      Security) e do Firebase (`GOOGLE_SERVICES_JSON`). Conferir troca de pessoa no mesmo celular, saída sem internet e reinstalação.
- [x] Conferir os recibos do Expo cerca de 15 minutos depois; `DeviceNotRegistered` desliga o aparelho.
- [x] E-mail independente: sai igual, com ou sem aparelho, com o push aceito ou recusado. Teste dos dois lados: Expo fora
      do ar não segura o e-mail; e-mail recusado não segura o push.
- [x] Pedido do cliente (guia nova, recálculo) continua avisando o responsável no escritório, no sino e por e-mail.
- [x] `EXPO_ACCESS_TOKEN` só em variável de ambiente; sem ela o push fica desligado.

### 5. Telas
- [x] Documentos (busca, situação, competência, departamento), guia (abrir o arquivo, marcar como paga, desfazer, histórico) e
      Início abrindo guias e documentos.
- [x] Conversas (lista, não lidas, escrever, remover, atualiza sozinha enquanto aberta) e "Pedir guia atualizada".
- [x] Comprovante de pagamento, com câmera, galeria ou arquivo.
- [x] Enviar (câmera, galeria e arquivo; foto em JPEG), nada a enviar, trocar, remover; aprovar e pedir ajuste. Os itens do Início abrem o mês certo. Bibliotecas do Expo: `expo-image-picker`, `expo-document-picker` e `expo-image-manipulator`.
- [x] Documentos pedidos dentro de processos: aviso em Enviar e itens do Início, junto com a tela de processos.
- [ ] Em celular de verdade: foto (inclusive HEIC), galeria, PDF, comprovante com valor e envio com internet ruim.
- [x] Processos e tarefa com as quatro abas.
- [x] Solicitações e pedido novo, com arquivos.
- [x] Notificações: lista, filtros, marcar uma ou todas, sino no Início.
- [x] Meus dados, trocar senha, esqueci minha senha, aparência.
- [x] Troca de empresa para quem tem mais de uma na mesma contabilidade; o Início avisa o que espera nas outras. Falta pôr no desenho.
- [x] Toque numa notificação abre a contabilidade, a empresa e o item dela.
- [x] Conferir contra a lista de recursos do portal: nada fica de fora (2026-12-29; só o filtro por tipo no Início não existe, como no desenho). Sem internet, a tela avisa e não perde o que foi
      digitado. O tempo real do portal (SSE) não existe no aplicativo: atualiza ao abrir, ao puxar e ao receber push.

### 6. Lembretes e empresa encerrada (API, portal e aplicativo)
- [x] Rotina diária: guia não paga e documento a enviar que vencem no dia seguinte. Uma vez por item, no sino, no push e por e-mail.
- [x] Empresa desativada pelo escritório: histórico só leitura para quem já tinha acesso, com escopo próprio e recusa em
      toda rota que grava. Pessoa desativada continua sem entrar. Revisão do `security-auditor`.

### 7. Lojas e piloto
- [ ] Perfil de publicação do EAS sem ferramentas de desenvolvimento; conferir as permissões do pacote gerado
      (`SYSTEM_ALERT_WINDOW` só serve ao desenvolvimento).
- [ ] Links de convite e de push por Universal Links e App Links: outro aplicativo pode registrar `tramita://`.
- [ ] TestFlight e teste interno do Google Play com a TechBR.
- [ ] Teste de segurança manual antes de publicar: token no celular, renovação com rede instável, destino do push.
- [ ] Ficha das lojas, política de privacidade, conta de demonstração com dados fictícios (a Apple exige em aplicativo
      com login) e o servidor no ar durante a revisão.
- [ ] Exclusão de conta: a Apple exige em aplicativo que cria conta. O nosso não cria (o acesso vem por convite), mas a
      página dela não trata desse caso. Incluir em "Meus dados" um pedido de exclusão ao escritório e explicar na revisão.
- [ ] Guia de ajuda e `docs/novidades/` para o Max repassar.

## Aparelhos de teste
- **iPhone 14** e **iPhone 8**: o 8 para no iOS 16, e o Expo atual exige iOS 16.4. Atualizar o 8 para a última versão
  disponível. Ele é o piso: tela menor, botão físico e Touch ID; o 14 cobre tela com recorte e Face ID.
- **Android**: celular de verdade para câmera, push e bateria; emulador só para outros tamanhos de tela.

## Riscos
- O Expo pode subir o iOS mínimo numa versão futura e o iPhone 8 deixar de servir: fixar a versão do SDK no início.
- O texto do push passa pelos servidores do Expo, da Apple e do Google: por isso é fixo e sem dado do cliente.
- Conta no CPF não pede D-U-N-S, mas a Apple pode recusar o aplicativo (regra 5.1.1(ix)). Não trava as etapas 1 e 2; o iPhone
  só entra depois da conta da Apple.
- No Google, conta pessoal nova exige 12 testadores por 14 dias: contar esse prazo antes da publicação.

## Fica para depois da primeira versão
- Compartilhar o comprovante do aplicativo do banco direto para o Tramita: no iPhone exige uma extensão própria.
- Filtros e busca nas notificações.

## O que depende do Max
- Contas da Apple e do Google Play depois do aplicativo pronto, com o CNPJ da empresa nova (2026-12-28, ver `docs/CONTAS-APLICATIVO.md`); conta do Expo e projeto do Firebase (push do Android).
- Um celular Android para a etapa 3.
- Política de privacidade publicada.
