# Contas para o aplicativo do cliente

Preços e regras conferidos em 2026-12-28. Nenhuma senha, token ou chave entra neste arquivo: guardar no gerenciador de senhas.

Em todas: e-mail do domínio da AutoHubs, verificação em duas etapas, conta em nome da empresa (não pessoal).

| Ordem | Conta | Para quê | Custo |
|---|---|---|---|
| 1 | D-U-N-S (Dun & Bradstreet) | Número da empresa que a Apple e o Google exigem | Gratuito |
| 2 | Expo | Gerar o pacote do iPhone e repassar as notificações | Gratuito para começar |
| 3 | Firebase | Entregar notificações no Android | Gratuito (plano Spark, sem cartão) |
| 4 | Apple Developer (organização) | Publicar no iPhone, testar e notificar | US$ 99 por ano |
| 5 | Google Play Console (organização) | Publicar no Android | Taxa única (conferir o valor no cadastro) |

## O que fazer em cada uma

- [ ] **D-U-N-S.** Consultar primeiro se a AutoHubs já tem, pela página da Apple. Razão social e endereço iguais aos do CNPJ: a Apple
      e o Google comparam. O pedido gratuito existe; recusar oferta paga de "acelerar".
- [ ] **Expo** (expo.dev). Criar a organização `autohubs` e, nela, o projeto `tramita`. Anotar o ID do projeto (não é secreto).
      Ligar **Enhanced Security for Push Notifications** e só depois criar o token de acesso, que vai direto no Dokploy
      (`EXPO_ACCESS_TOKEN`, só no `worker`).
- [ ] **Firebase** (console.firebase.google.com). Criar o projeto `tramita`, plano Spark, sem Analytics. Adicionar um aplicativo Android
      com o pacote `br.com.autohubs.tramita` e baixar o `google-services.json`. A chave da conta de serviço, que o Expo usa para
      enviar, é secreta: vai direto na conta do Expo, nunca no chat nem no repositório.
- [ ] **Apple Developer.** Inscrever como organização. Pede D-U-N-S, site no ar no domínio da empresa, e-mail desse domínio e alguém com
      autoridade para assinar pela empresa.
- [ ] **Google Play Console.** Abrir como **organização**. Conta pessoal nova exige teste com 12 pessoas por 14 dias seguidos, e não dá
      para converter depois.

## Antes de publicar

- [ ] Confirmar o identificador `br.com.autohubs.tramita`: não muda depois da primeira publicação.

## Registro

| Conta | E-mail usado | Quem administra | Criada em | Vence em |
|---|---|---|---|---|
| D-U-N-S | | | | |
| Expo | | | | |
| Firebase | | | | |
| Apple Developer | | | | |
| Google Play Console | | | | |
