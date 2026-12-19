# Importação de clientes por planilha — desenho

Data: 2026-12-19 · Peça 1 de 3 da "facilidade de implantação"

## Por que

Implantar um escritório hoje é lento: o escritório nasce vazio e cada cliente é cadastrado à mão, num
formulário de 3 abas que só salva completo. A base de clientes de um escritório chega numa planilha
(exportada do Domínio ou do Questor, ou montada pelo escritório). No começo quem implanta é a AutoHubs
(Max); com escala, o próprio escritório faz, com alguém treinando. Então a importação é uma **tela do
escritório**, à prova de uso por quem não é técnico — não um script interno.

Sucesso: colocar 200–500 clientes no ar em minutos, com cada erro apontado na linha certa, sem duplicar
nada ao corrigir e reenviar, e sem que os clientes recebam convite antes da hora.

## As três peças (contexto)

1. **Importação de clientes** — este documento.
2. Importação das definições de tarefas recorrentes e de modelos de OS — depois, desenho próprio.
3. Grupos de tarefas e vínculos com clientes (aplicar em lote), feitos **depois** da importação, à mão
   e conferidos — desenho próprio.

## Objetivos

- Escritório baixa um **modelo .xlsx gerado para ele**, com listas suspensas dos dados dele.
- Envia a planilha preenchida, vê uma **prévia** com erros por linha e confirma.
- O **worker** cria os clientes em segundo plano; a tela mostra o progresso; fica um **histórico**.
- Os contatos do portal entram com **convite pendente**; o escritório dispara depois, em lote.

## Fora do escopo (não fazer)

- Vincular cliente a tarefas recorrentes, abrir OS ou processos (peças 2 e 3).
- **Atualizar** cliente existente. A importação **só cria**; cliente que já existe é ignorado.
- Consultar CNPJ em API externa. O endereço vem da planilha (a consulta segue só no cadastro manual,
  por causa dos limites).
- Ler a exportação nativa do Domínio/Questor ou mapear colunas livres: só o nosso modelo.
- Mais de um contato do portal por linha.
- CSV.

## Anti-objetivos (seria falha mesmo funcionando)

- Gravar cliente meio feito (sem departamento, sem contato, com responsável inválido).
- Mandar convite a clientes durante a importação.
- Mexer em cliente que já está em uso.
- Importação que para no meio sem dizer até onde foi, ou que duplica ao repetir.
- Passar do limite do plano.

## Decisões tomadas com o Max

| Decisão | Escolha |
|---|---|
| Formato | Modelo nosso, `.xlsx`, gerado por escritório ("Baixar modelo") |
| Pré-requisito | Departamentos e equipe cadastrados antes; "Baixar modelo" bloqueado sem pelo menos 1 departamento com alguém da equipe |
| Departamentos | Uma coluna por departamento do escritório, com lista suspensa dos responsáveis possíveis (membros daquele departamento + ORG_ADMIN, ativos). Em branco = departamento não atende o cliente. Pelo menos um preenchido por linha |
| Endereço | Na planilha. Obrigatório para PJ (CEP, logradouro, número, bairro), opcional para PF — mesma regra do cadastro manual. Cidade + UF sempre obrigatórias |
| Contato do portal | Obrigatório: pelo menos um e-mail por cliente (nome + e-mail; telefone opcional). Recebe acesso a **todos** os departamentos que atendem o cliente; ajuste fino depois na tela |
| Convite | Não enviado na importação. Contato fica com convite pendente; botão "Enviar convites pendentes" (geral, não só da importação) dispara em lote |
| Cliente existente | Só criar. Código ou CNPJ/CPF já usado por cliente ativo → linha "já existe, ignorada" |
| Linhas com erro | Importa só as linhas sem erro; as com erro saem num arquivo para baixar (mesma planilha + coluna "Erro") para corrigir e reenviar |
| Limite do plano | Se as linhas válidas passarem das vagas do plano, a prévia avisa e **não importa nada** |
| Arquitetura | **C**: API lê e confere, prévia salva em tabela, worker (BullMQ) grava em segundo plano, tela de progresso e histórico |
| Envio em lote de convites | Só para quem **nunca recebeu convite**; quem foi convidado e não aceitou segue no "Reenviar convite" individual |
| Quem importa | Sempre pela tela do escritório (ORG_ADMIN/ORG_MANAGER). Enquanto a AutoHubs implanta, o Max usa a conta do admin do escritório. Importar pelo painel Master / "entrar como o escritório" fica **fora** — é uma decisão de segurança à parte |

## Abordagens consideradas

- **A. Ler a planilha no navegador** e mandar as linhas para a API. Mais leve no servidor, mas a validação
  fica duplicada (web e API), o bundle do web cresce e o modelo com listas continua sendo gerado na API.
  Descartada.
- **B. API lê, confere e grava na mesma requisição.** Mais simples, mas cada cliente custa ~150 ms
  (transação com trava da org + hash da senha inutilizável do convite): 300 clientes ≈ 1 min de tela
  parada, e um timeout deixa a importação pela metade sem saber onde parou. Descartada.
- **C. API confere, worker grava** (escolhida). Aguenta planilha grande e queda no meio (retoma sem
  duplicar), deixa registro de auditoria e a tabela de importações serve às peças 2 e 3.

## Como funciona

### 1. Baixar modelo — `GET /clients/import/template`

Admin ou gerente (mesmo papel de `POST /clients`). Gera o `.xlsx` na hora:

- **Aba "Clientes"** (a que se preenche), colunas nesta ordem:
  `Código* | Nome / Razão social* | Tipo (PF/PJ)* | CNPJ / CPF* | Inscrição estadual | CEI | CAEPF |
  CEP | Logradouro | Número | Complemento | Bairro | Cidade* | UF* | Telefone | WhatsApp | Observações |
  <Departamento A>: responsável | <Departamento B>: responsável | … |
  Contato do portal: nome* | Contato do portal: e-mail* | Contato do portal: telefone`
  (`*` = sempre obrigatório; endereço obrigatório se PJ.)
- **Listas suspensas** (validação de dados do Excel): Tipo (PF/PJ), UF (27), e para cada coluna de
  departamento os responsáveis possíveis daquele departamento, mostrados como `Nome (e-mail)` — o
  e-mail desfaz homônimos e é o que a importação usa para achar a pessoa.
- **Aba "Instruções"**: uma linha por coluna (o que pôr, se é obrigatória), e o aviso de que o
  endereço PJ é obrigatório e que o convite não é enviado na importação.
- Listas longas ficam numa aba oculta ("Listas") referenciada pela validação.
- O arquivo traz uma marca do escritório e da versão do modelo (aba oculta ou propriedade do
  documento) para a importação recusar modelo de outro escritório com mensagem clara.
- Sem departamento com alguém da equipe: 409 com a mensagem do que falta; a tela leva a
  Configurações › Departamentos / Usuários.

### 2. Enviar e conferir — `POST /clients/import` (multipart, 1 arquivo)

Admin ou gerente, `checkSubscription`. Limites: arquivo até 5 MB, até 2.000 linhas preenchidas
(acima disso, 422 pedindo para dividir). Só `.xlsx`, conferido pelo conteúdo (é um zip com a estrutura
do Excel), não só pela extensão.

**Proteção contra arquivo malicioso (zip bomb / DoS)** — obrigatório, antes de entregar ao parser:
- ler o diretório central do zip e recusar (422) se a soma descomprimida passar de um teto (ex.: 50 MB),
  se houver entradas demais (ex.: > 200) ou taxa de compressão absurda numa entrada;
- recusar `.xlsm`/macros (`vbaProject.bin`), vínculos externos (`externalLinks/`) e conexões de dados;
- ler com teto de linhas **e** colunas, abortando ao passar (não contar só depois do parse);
- o parse roda fora do event loop da API, com tempo e memória limitados — reaproveitar
  `lib/isolated-worker.ts` (o mesmo usado no PDF). Estourou → 422 "arquivo não pôde ser lido".
- célula com **fórmula** (ou com tipo diferente de texto/número/data) vira erro daquela linha, nunca é
  avaliada; rich text é convertido para texto puro.

A API lê a aba "Clientes" e confere **cada linha** com as mesmas regras do cadastro manual
(reaproveitar `companyFieldsObject` / `refineCompanyFields` e a normalização de documento), mais:

- **Cidade**: pelo nome dentro da UF, ignorando acento e caixa (`findMunicipalityByName` já existe).
  Não achou → erro na linha ("cidade não encontrada em SE"), com até 3 sugestões parecidas no texto.
- **Responsáveis**: o e-mail entre parênteses tem de ser de alguém ativo do escritório que pode ser
  responsável naquele departamento **agora** (a equipe pode ter mudado depois do download).
- **Contato do portal**:
  - e-mail repetido em várias linhas da planilha = **a mesma pessoa** com acesso a vários clientes
    (comum: o contador de um grupo de empresas). Nome deve bater; se divergir, vale o da primeira
    linha e as outras ganham aviso.
  - e-mail de um usuário do portal que **já existe** no escritório → reaproveita essa pessoa (ganha
    acesso ao cliente novo), com aviso na linha.
  - e-mail de alguém da **equipe** do escritório → erro (o portal é para o cliente). A checagem olha
    só a equipe **deste** escritório; a mensagem nunca revela se o e-mail existe em outro escritório.
- **Duplicados**: código ou CNPJ/CPF já usado por cliente ativo → "já existe, ignorada" (aviso, não
  erro). Código ou CNPJ/CPF repetido **dentro da planilha** → erro nas duas linhas.
- **Limite do plano**: conta as linhas que serão criadas contra as vagas livres.

Resposta: a prévia — totais (prontas, ignoradas, com erro), a lista de problemas por linha (número da
linha do Excel, coluna, mensagem em pt-BR) e se pode confirmar. A prévia é **gravada** (tabela abaixo)
com as linhas já normalizadas; o arquivo original não é guardado.

### 3. Confirmar — `POST /clients/import/:id/confirm`

Só a mesma organização, só prévia no estado `PREVIEW` e com menos de 24 h. Reconfere o limite do
plano; se não couber mais, 422. Muda para `QUEUED` e põe um job na fila `client-import-queue`.
Confirmar duas vezes não cria dois jobs (troca de estado guardada, `updateMany` com `status: PREVIEW`,
e `jobId = importId` na fila). O payload do job leva `{ importId, organizationId }`; o worker confere
que a importação pertence a essa organização antes de qualquer gravação.

### 4. Gravar — worker

Para cada linha pronta, em ordem, **uma transação por cliente** reaproveitando o caminho do cadastro
manual (`createClient`: trava da org, vaga do plano, responsáveis, cobertura), com duas diferenças:

- o contato do portal é criado **sem enviar convite** (senha inutilizável, `passwordSetAt` vazio — o
  estado "convite pendente" que já existe). Hoje `createClient` sempre chama `inviteAll`; o caminho
  ganha uma opção explícita (`sendInvites: false`) ou um núcleo extraído usado pelos dois — uma regra só;
- a linha nunca consulta API externa;
- **contato pelo e-mail**: imediatamente antes de montar cada cliente, o worker procura o usuário do
  portal por `(organizationId, email)`. Achou (criado numa linha anterior desta importação ou já
  existente) → entra como `existingId`; não achou → cria. Assim a 2ª linha com o mesmo e-mail não bate
  no 409 de e-mail repetido.

**Idempotência**: cada linha é um registro em `ClientImportRow` (ver Modelagem), e a marcação
`status = CREATED, clientId` é gravada **na mesma transação** que cria o cliente. Hoje `createClient`
abre a própria `$transaction`; o núcleo compartilhado precisa **receber o `tx` do chamador** (ou um
callback executado dentro da transação) — gravar a marca depois do commit reabre a janela. Se o job cair no
meio, ao retomar pula as linhas `CREATED` — não existe janela entre criar o cliente e marcar a linha.
Linha que falhar na hora de gravar (ex.: alguém criou à mão o mesmo código entre a prévia e a
confirmação) vira `ERROR` com a mensagem e o job segue. Vaga do plano acabou no meio (outro cadastro
concorrente) → aquela linha e as seguintes viram erro "limite do plano atingido"; o job termina `DONE`
com o parcial.

Retomada: um job que caiu com a importação em `RUNNING` (worker reiniciado, nova tentativa) volta a
processar as linhas `READY` em ordem e pula as `CREATED`/`ERROR`/`SKIPPED` — mesmo caminho da 1ª vez.

Fila: `attempts` 3 com backoff exponencial; no `failed` final o estado vira `FAILED`, mantendo as
linhas já criadas (a tela mostra até onde foi). Os totais da importação são recontados das linhas ao
fim (e a cada lote de progresso), não incrementados à mão.

Não dispara aviso de "cliente criado" nem e-mail. Um evento SSE de progresso a cada N linhas
(ou a tela consulta o estado a cada poucos segundos — escolha do builder).

### 5. Acompanhar e histórico

- `GET /clients/import/:id` — estado, totais, progresso.
- `GET /clients/import` — histórico do escritório (quem, quando, arquivo, totais, estado).
- `GET /clients/import/:id/errors.xlsx` — as linhas com erro, no formato do modelo + coluna "Erro",
  para corrigir e reenviar (as que entraram viram "já existe" no reenvio). **Injeção de fórmula**:
  toda célula é gravada com tipo texto (nunca fórmula), e valor que começa com `=`, `+`, `-`, `@`, tab
  ou CR ganha um `'` na frente — inclusive a coluna "Erro", que repete valores enviados.

### 6. Enviar convites pendentes — `POST /client-users/invites/send-pending`

Admin ou gerente. Envia o convite, pela fila (não na requisição), a quem **nunca recebeu convite**
(decidido com o Max): usuário do portal **ativo** do escritório, com `passwordSetAt` vazio **e sem
nenhum link de convite** (`password_links` kind `INVITE`, usado ou não). Ficam de fora:
- quem já foi convidado e ainda não criou senha (link valendo ou vencido) → continua com o "Reenviar
  convite" individual que já existe; o lote não cancela link que a pessoa talvez ainda vá usar nem
  manda e-mail/WhatsApp de novo a quem já recebeu;
- contato cujos clientes estão todos desativados (não tem o que ver no portal).

Respeita o canal do escritório (e-mail; WhatsApp se ligado e com telefone). Opcional: filtrar por
importação (`importId`). Resposta: quantos vão sair. Proteção contra clique repetido (uma execução por
vez por escritório). Na tela de usuários do portal e no fim da importação: "N contatos sem convite —
Enviar convites".

A lista de usuários do portal passa a separar **"Convite não enviado"** (sem link) de **"Convite
enviado"** (link criado, senha ainda não definida) — hoje os dois aparecem como "convite pendente".

## Modelagem

Nova tabela (nome e campos finais do builder):

```
ClientImport
  id, organizationId (FK, índice), createdById (User)
  fileName, status: PREVIEW | QUEUED | RUNNING | DONE | FAILED
  totalRows, readyRows, skippedRows, errorRows, createdCount
  createdAt, startedAt, finishedAt

ClientImportRow
  id, importId (FK, cascade), rowNumber (linha do Excel)
  status: READY | SKIPPED | ERROR | CREATED
  data Json        -- linha normalizada (o que vai para o cadastro)
  original Json    -- células como vieram (para o errors.xlsx)
  problems Json    -- [{ column, message, level: error|warning }]
  clientId (FK opcional, SetNull)
  único (importId, rowNumber); índice (importId, status)
```

Linhas em tabela própria (e não um JSON na importação) para que a marcação `CREATED` entre na mesma
transação do cliente e para não regravar 2.000 linhas a cada cliente. Prévias `PREVIEW` com mais de
7 dias são apagadas (com as linhas) por um **cron novo** de limpeza — o que existe hoje
(`workers/password-links-purge.cron`) só cuida de links de senha; pode virar um cron de limpezas
gerais ou ficar separado, escolha do builder. Importações concluídas ficam como histórico. Dados
pessoais (e-mail, telefone) ficam nas linhas enquanto existirem — o builder decide se apaga as linhas
dos concluídos após N dias, mantendo os totais na `ClientImport`.

Nenhuma mudança em `Client`/`ClientUser`. Migration só adiciona as duas tabelas e os enums.

## Telas (web)

- **Clientes › Importar planilha** (botão ao lado de "Novo cliente"), passos:
  1. **Baixar modelo** (com o aviso dos pré-requisitos se faltarem);
  2. **Enviar planilha** → prévia: cartões de totais e tabela de problemas (linha, coluna, mensagem),
     filtro "só erros", "Baixar linhas com erro"; botão **Importar N clientes** (desligado se o plano
     não comporta ou se não há linhas prontas);
  3. **Progresso** ("120 de 300") → resumo final com "Baixar linhas com erro" e "Enviar convites".
- **Histórico de importações** (lista simples na mesma página).
- **Usuários do portal**: aviso + botão "Enviar convites pendentes".

## Segurança e regras

- Papel: ORG_ADMIN e ORG_MANAGER (como `POST /clients`); tudo filtrado pela organização do token,
  inclusive o `:id` da importação.
- Upload: só `.xlsx` validado pelo conteúdo, 5 MB, 2.000 linhas, com as proteções contra zip bomb do
  passo 2; a biblioteca de planilha não pode avaliar fórmulas nem baixar recursos externos. Células
  lidas como texto (CNPJ/CEP com zero à esquerda, números grandes não podem virar notação científica).
- `errors.xlsx` e modelo gerados sem fórmula vinda do usuário (escape do passo 5).
- Rate limit **por escritório** (chave `organizationId`, não por IP/usuário como o plugin padrão de 1
  minuto): `config.rateLimit` por rota com `keyGenerator` e janela própria, ou contador no Redis.
  Orçamento inicial: envio (`POST /clients/import`) 10/hora; modelo e `errors.xlsx` 30/hora; `confirm`
  10/hora; `send-pending` 3/hora (além da trava de uma execução por vez).
- Logs sem dados pessoais (só id da importação e contagens).
- Doc da API (catálogo `src/api-docs`, `audit:routes`, `docs:api`) e `docs/SPEC.md` no mesmo commit.
- Ajuda: página nova em `apps/docs` ("Importar clientes") e o passo 7 de `comeco/implantacao.md`
  apontando para ela.

## Decisões do autor (conferir)

- Colunas de departamento casam pelo **id do departamento** guardado no modelo (aba oculta), não pelo
  nome: renomear um departamento depois do download não quebra a importação.
- Contato do portal que já existe mas está **desativado** → erro na linha (o cadastro manual também
  recusa, por falta de cobertura).
- Envio em lote pelo WhatsApp com ritmo (fila, intervalo entre mensagens) para não ser bloqueado.
- As células originais das linhas com erro ficam guardadas (`ClientImportRow.original`) para gerar o
  `errors.xlsx` igual ao que foi enviado.
- Linhas em tabela própria `ClientImportRow`, com a marcação de criada na mesma transação do cliente
  (idempotência sem janela) — no lugar do JSON único da primeira versão.
- Rate limit por escritório com os orçamentos da seção de segurança.
- Vaga do plano acabou durante o job → linhas restantes viram erro, importação termina com o parcial.
- Duas importações ao mesmo tempo no mesmo escritório: o índice único parcial (código/CNPJ/CPF) e a
  checagem de vaga por cliente no worker já seguram; a segunda vê "já existe" nas linhas repetidas.

## Deixado para o builder

- Biblioteca de planilha (ler e gerar com validação de dados; ex. exceljs) — conferir a doc atual antes.
- Polling vs. SSE para o progresso.
- Tamanho do lote de progresso, nomes finais de tabela/campos/rotas.
- Se a prévia reaproveita literalmente `createClient` ou um núcleo extraído dele (o importante: uma regra
  só para manual e importação).
- Limpeza das linhas de importações antigas; cron novo ou cron de limpezas gerais.
- Tetos exatos do zip (descomprimido, nº de entradas, taxa) e do worker isolado (tempo, memória).
