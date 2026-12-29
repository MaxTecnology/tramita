# Contas para o aplicativo do cliente

Preços e regras conferidos em 2026-12-28. Nenhuma senha, token ou chave entra neste arquivo: guardar no gerenciador de senhas.

Em todas: um e-mail que só o Max controla, de preferência do domínio da AutoHubs, e verificação em duas etapas.

**Decisão de 2026-12-28:** primeiro terminar o aplicativo; Apple e Google Play só depois, já com o CNPJ da empresa nova. A AutoHubs hoje
é MEI, e a Apple manda empresa de uma pessoa só se inscrever como indivíduo. Com a empresa aberta, pedir logo o D-U-N-S (gratuito, o
Google fala em até 30 dias) e abrir as duas contas como **organização**. O que está abaixo sobre CPF vale só se a decisão mudar.
Expo e Firebase não dependem disso e já podem ser criados.

| Ordem | Conta | Para quê | Custo |
|---|---|---|---|
| 1 | Expo | Gerar o pacote do iPhone e repassar as notificações | Gratuito para começar |
| 2 | Firebase | Entregar notificações no Android | Gratuito (plano Spark, sem cartão) |
| 3 | Apple Developer (indivíduo) | Publicar no iPhone, testar e notificar | US$ 99 por ano |
| 4 | Google Play Console (pessoal) | Publicar no Android | Taxa única (conferir o valor no cadastro) |

## O que fazer em cada uma

- [ ] **Expo** (expo.dev). Criar a organização `autohubs` e, nela, o projeto `tramita`. Anotar o ID do projeto (não é secreto).
      Ligar **Enhanced Security for Push Notifications** e só depois criar o token de acesso, que vai direto no Dokploy
      (`EXPO_ACCESS_TOKEN`, só no `worker`).
- [ ] **Firebase** (console.firebase.google.com). Criar o projeto `tramita`, plano Spark, sem Analytics. Adicionar um aplicativo Android
      com o pacote `br.com.autohubs.tramita` e baixar o `google-services.json`. A chave da conta de serviço, que o Expo usa para
      enviar, é secreta: vai direto na conta do Expo, nunca no chat nem no repositório.
- [ ] **Apple Developer.** Inscrever como **indivíduo**, com o nome completo igual ao do documento. Esse nome aparece na loja.
- [ ] **Google Play Console.** Abrir como **pessoal**. Aparecem na loja o nome, o país e o e-mail de contato. Antes de publicar, exige
      teste com 12 pessoas inscritas por 14 dias seguidos.

## Riscos de publicar no CPF

- **A Apple pode recusar.** A regra 5.1.1(ix) quer que a empresa publique aplicativos de áreas reguladas (como finanças) ou que lidem com
  informação sensível. O Tramita mostra guias e documentos. Se recusar, o caminho é ter uma pessoa jurídica (LTDA, que pode ser de um
  sócio só), pedir o D-U-N-S (gratuito) e converter a conta ou transferir o aplicativo.
- **Contratos com as lojas** ficam em nome do Max.

## Antes de publicar

- [ ] Separar as 12 pessoas do teste do Google (com celular Android).
- [ ] Confirmar o identificador `br.com.autohubs.tramita`: não muda depois da primeira publicação.

## Registro

| Conta | E-mail usado | Quem administra | Criada em | Vence em |
|---|---|---|---|---|
| Expo | | | | |
| Firebase | | | | |
| Apple Developer | | | | |
| Google Play Console | | | | |
