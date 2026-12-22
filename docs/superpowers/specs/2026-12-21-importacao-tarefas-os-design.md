# Importação de tarefas recorrentes e modelos de OS por planilha — desenho

Data: 2026-12-21 · Peça 2 de 3 da "facilidade de implantação"
Peça 1 (clientes): `docs/superpowers/specs/2026-12-19-importacao-clientes-design.md`

## Por que

Implantar um escritório exige cadastrar o "catálogo de trabalho" dele: as obrigações recorrentes
(DCTFWeb, DAS, FGTS, ISS, folha...) com vencimento, competência, documentos pedidos e entregues, e os
modelos de OS. Hoje é uma tela por tarefa, com muitos campos, e a parte mais trabalhosa (vencimento
diferente por estado/cidade, listas de documentos) é exatamente a que mais demora. A importação põe o
catálogo inteiro no ar a partir de uma planilha, com a prévia mostrando o resultado calculado de cada
tarefa antes de gravar.

Um catálogo pronto mantido pela AutoHubs (o escritório só marca o que usa) foi considerado e fica para
depois: o Max quer primeiro a média de alguns escritórios reais para montar o catálogo.

Sucesso: catálogo de um escritório (dezenas de tarefas e OS, com vencimentos por local e documentos)
importado em minutos, cada erro apontado na aba e linha certas, e quem confere vê na prévia a próxima
data de cada tarefa calculada pelas mesmas regras que geram as tarefas de verdade.

## As três peças (contexto)

1. Importação de clientes — pronta.
2. **Importação de tarefas recorrentes e modelos de OS** — este documento.
3. Vínculos com clientes (aplicar em lote), feitos **depois**, à mão e conferidos — desenho próprio.

## Objetivos

- Administrador do escritório baixa um **modelo .xlsx gerado para ele**, com listas suspensas dos
  departamentos e dos tipos de documento do robô dele.
- Preenche quatro abas, envia, vê a **prévia** com erros por aba/linha e com o **resultado calculado**
  de cada tarefa recorrente, e confirma.
- A gravação é **tudo ou nada**, numa transação, na hora (sem worker).
- Fica um **histórico** de importações na tela (quem, quando, arquivo, o que foi criado).

## Fora do escopo (não fazer)

- Vincular tarefas a clientes, gerar tarefas, abrir OS (peça 3).
- **Atualizar** tarefa recorrente ou modelo de OS existente. Só cria; nome já usado → pulado.
- Criar departamentos, usuários ou tipos de documento do robô pela planilha (cadastrados antes).
- Montar Processos (encadeamento de OS com dependências): continua na tela.
- Catálogo pronto da AutoHubs.
- Importar pelo painel Master. CSV. Ler exportação do Domínio/Questor.

## Anti-objetivos (seria falha mesmo funcionando)

- Gravar parte da planilha (tarefa criada sem os documentos ou sem as regras de vencimento dela).
- Gravar algo diferente do que a prévia mostrou (o banco mudou entre a prévia e a confirmação).
- Alterar tarefa ou OS já cadastrada (pode estar vinculada a clientes e ter gerado tarefas).
- Disparar qualquer aviso ou gerar qualquer tarefa ao importar.
- Gerente ou membro conseguir criar tarefa recorrente ou modelo de OS pela importação (na tela, só
  Administrador cria).

## Decisões tomadas com o Max

| Decisão | Escolha |
|---|---|
| Formato | Modelo nosso, `.xlsx`, gerado por escritório ("Baixar modelo") |
| Conteúdo | Tudo pela planilha, em 4 abas: Recorrentes, OS, Vencimento local, Documentos |
| Reenvio | Nome já cadastrado no escritório (tarefa ou OS) → **pulado**, nunca alterado; o que é dele nas outras abas também é ignorado |
| Nomes na planilha | Únicos; repetido → erro na prévia |
| Gravação | **Tudo ou nada**, numa transação |
| Prévia | Mostra, por tarefa recorrente, o resultado calculado (próximo vencimento, competência, data de criação; por local quando houver) |
| Semanal | "Dia do vencimento" = dia da semana (Segunda…Domingo); colunas de mês/criação ignoradas |
| Cidade | Digitada como `Nome/UF`; busca ignora acento e maiúsculas; inexistente → erro na linha |
| Abrangência | Deduzida da aba "Vencimento local" (sem linhas = Federal; só UF = Estadual; só cidades = Municipal; misturar = erro) |
| Tipos do robô | A importação não cria tipos; lista suspensa com os existentes (globais + do escritório) |
| Padrões | Os mesmos da tela de cadastro (ver colunas) |
| Histórico | Sim, na tela (por isso a opção 2) |

## Abordagens consideradas

1. **Igual à de clientes** (prévia gravada, confirmação pelo worker, histórico). Descartada: o worker
   existe lá por milhares de linhas e criação parcial; aqui são dezenas de linhas, tudo ou nada — o
   worker só acrescentaria espera, estados intermediários ("presa na fila") e peças.
2. **Prévia gravada, confirmação na hora** — **escolhida**. Uma tabela guarda a prévia (conteúdo
   normalizado) e serve de histórico; confirmar revalida contra o banco atual e grava numa transação.
3. Sem guardar nada (reenviar o mesmo arquivo com hash na confirmação, registro só na trilha de
   auditoria). Mais simples, mas sem histórico visível na tela — o Max quer o histórico.

## Como funciona

### Pré-requisitos e acesso

- Papel: **somente ORG_ADMIN** (na tela, criar tarefa recorrente e criar modelo de OS já são só do
  Administrador — rotas `adminOnly`). `checkSubscription`
  nas rotas de escrita. Rate limit no envio, como na importação de clientes.
- "Baixar modelo" bloqueado sem pelo menos 1 departamento (mensagem levando a Configurações ›
  Departamentos). `Department` não tem "ativo" nem exclusão lógica: vale qualquer departamento do
  escritório.

### Modelo (.xlsx gerado na hora)

Aba de instruções curta + 4 abas + uma aba oculta de listas. Cabeçalhos com `*` são obrigatórios;
vazio nos opcionais = padrão entre parênteses (o mesmo do formulário da tela,
`apps/web/src/pages/app/settings/RecurringTemplateForm.tsx` `EMPTY_FORM`).

**Recorrentes** (1 linha por tarefa)

| Coluna | Valores | Campo |
|---|---|---|
| Nome* | texto | `title` |
| Departamento* | lista (departamentos do escritório) | `departmentId` |
| Periodicidade* | Semanal / Mensal / Trimestral / Anual | `periodicity` |
| Dia do vencimento* | 1–31; semanal: Segunda…Domingo (1–7) | `dueDayOfPeriod` |
| Nos meses | trimestral: "Jan, Abr, Jul, Out" / "Fev, Mai, Ago, Nov" / "Mar, Jun, Set, Dez"; anual: Janeiro…Dezembro | `dueMonthAnchor` (obrigatório para trimestral/anual) |
| Se cair no fim de semana (Manter) | Manter / Antecipar / Adiar | `dueBusinessDayRoll` |
| Refere-se a (Mês anterior) | Mesmo mês / Mês anterior / 2 meses antes / 3 meses antes | `competenceMonthOffset` |
| Criar a tarefa no dia (20) | 1–31 | `generationDayOfPeriod` |
| Do (mês anterior ao vencimento) | mesmo mês do vencimento / mês anterior… / 2 meses antes… / 3 meses antes… | `generationMonthOffset` |
| Meta interna em dias (0) | inteiro (negativo = antes) | `targetOffsetDays` |
| Se a meta cair no fim de semana (Manter) | Manter / Antecipar / Adiar | `targetBusinessDayRoll` |
| Prioridade (Média) | Baixa / Média / Alta / Urgente (os valores de `Priority`) | `priority` |
| Instruções para a equipe | texto | `description` |
| Cliente vê (Sim) | Sim / Não | `visibleToClient` |
| Concluir automaticamente (Não) | Sim / Não | `autoCompleteOnAllActivitiesDone` |
| Avisar por WhatsApp (Sim) | Sim / Não | `notifyViaWhatsapp` |
| Avisar por e-mail (Não) | Sim / Não | `notifyViaEmail` |
| Só para os locais listados (Não) | Sim / Não | `onlyListedLocations` (só faz sentido com linhas em Vencimento local) |

Criadas sempre ativas (`isActive = true`); sem clientes vinculados, não geram nada.

**OS** (1 linha por modelo)

| Coluna | Valores | Campo |
|---|---|---|
| Nome* | texto | `name` |
| Departamento* | lista | `departmentId` |
| Prioridade (Média) | lista | `priority` |
| Prazo em dias úteis | inteiro ≥ 1; vazio = sem prazo | `deadlineBusinessDays` |
| Pede competência (Não) | Sim / Não | `requiresCompetence` |
| Pode abrir avulsa (Sim) | Sim / Não | `usableStandalone` |
| Usada em processos (Não) | Sim / Não | `usableInProcess` |
| Cliente vê (Sim) | Sim / Não | `visibleToClient` |
| Concluir automaticamente quando tudo for entregue (Não) | Sim / Não | `autoCompleteOnAllDelivered` |
| Descrição | texto | `description` |

Regras do serviço de modelos de OS (`assertModelRules`) valem igual: pelo menos um de "Pode abrir
avulsa" / "Usada em processos" = Sim ("Marque onde essa OS é usada"); OS com algum documento entregue
com "Tipo do robô" exige "Pede competência = Sim". Nome até 120 caracteres, descrição até 2.000 (limites
do schema).

**Vencimento local** (opcional; só tarefas recorrentes)

| Coluna | Valores |
|---|---|
| Tarefa* | nome de uma linha da aba Recorrentes |
| UF | sigla (lista com as 27) |
| Cidade | `Nome/UF` (texto) |
| Dia do vencimento* | 1–31 |
| Se cair no fim de semana (Manter) | Manter / Antecipar / Adiar |

Cada linha tem UF **ou** Cidade (não as duas, não nenhuma). Mesma UF/cidade repetida para a mesma
tarefa → erro. Vira `RecurringDueRule` (`uf` ou `ibgeCityCode`).

**Documentos** (opcional; tarefas e OS)

| Coluna | Valores |
|---|---|
| Tarefa ou OS* | nome de uma linha da aba Recorrentes ou da aba OS |
| Tipo* | Pedido ao cliente / Entregue |
| Documento* | texto |
| É guia de pagamento (Não) | Sim / Não — só vale para "Entregue" |
| Tipo do robô | lista (tipos ativos acessíveis ao escritório: globais + do escritório), ou vazio — só vale para "Entregue" |

"É guia de pagamento" = Sim ou "Tipo do robô" preenchido em linha "Pedido ao cliente" → erro na linha.

**Identificação do tipo do robô:** pelo rótulo da lista, `CÓDIGO – Nome` (ex.: `DAS – Documento de
Arrecadação do Simples`). O código é único entre os globais e único dentro do escritório, mas um tipo do
escritório pode ter o mesmo código de um global; nesse caso o do escritório aparece como
`CÓDIGO – Nome (do escritório)`, e os dois rótulos são diferentes. A prévia casa pelo rótulo exato (sem
diferença de maiúsculas/espaços) e mostra qual tipo foi resolvido; rótulo sem correspondência → erro.

A ordem das linhas de uma mesma tarefa/OS e tipo define `position`. Vira
`RecurringTaskTemplateDocument` / `OSModelDocument` (pedido → `request*`, entregue → `delivery*`).

### Regras de validação (prévia)

- Cabeçalhos conferidos por nome (ordem livre); aba ausente ou coluna obrigatória ausente → erro geral.
- Linhas totalmente vazias são ignoradas.
- Nomes: `trim`, comparação sem diferença de maiúsculas/acentos. Nome único **entre as abas
  Recorrentes e OS juntas** (a aba Documentos referencia os dois pelo nome — o mesmo nome nas duas abas
  seria ambíguo → erro).
- Nome que já existe no escritório (tarefa recorrente ou modelo de OS, ativo ou não) → linha "já
  existe, será pulada"; as linhas dela em Vencimento local e Documentos ficam "ignoradas (tarefa
  pulada)" — não são erro.
- Referência em Vencimento local/Documentos a nome que não está na planilha → erro na linha.
- Departamento inexistente no escritório, tipo do robô inexistente/inativo, cidade não encontrada na UF,
  valores fora das listas, números fora da faixa → erro na linha, com a coluna.
- "Nos meses": trimestral aceita só os 3 grupos (convertidos em `dueMonthAnchor` 1, 2 ou 3); anual
  aceita Janeiro…Dezembro (1–12); obrigatório nas duas, ignorado em mensal/semanal. O Zod aceita 1–12
  para qualquer periodicidade, por isso esta regra é da importação.
- Semanal: dia do vencimento (e de cada linha de Vencimento local) 1–7.
- **Fonte única das regras:** a importação monta o mesmo objeto de entrada que a tela manda e o valida
  com os **mesmos schemas Zod e as mesmas asserções dos services**. Várias regras estão só nos
  services; estado atual de cada uma e o que falta (**pré-requisito do trabalho**):
  - `assertDayOfPeriodValid` (`recurring-templates.service.ts`): pura, não exportada → exportar.
  - `assertDueRulesValid` (mesmo arquivo; forma da exceção por abrangência, UF/cidade repetida, cidade
    inexistente, `onlyListedLocations` em federal, dia semanal > 7): já aceita `db` opcional, não
    exportada → exportar.
  - `assertDeliveryObligations` (mesmo arquivo; tipo do robô acessível ao escritório): exportada, mas
    usa o `prisma` global (via `assertObligationTypeAccessible`) → aceitar `tx`.
  - `assertDepartmentBelongsToOrg` (`departments.service.ts`): exportada, usa o `prisma` global →
    aceitar `tx`.
  - `assertModelRules` (`os-models.service.ts`): pura, não exportada → exportar.
  Usadas pela tela, pela prévia e pela confirmação, sem cópia.
  Teste de regressão: a tela continua respondendo igual (mesmos códigos e mensagens). Uma linha que a
  prévia aprova não pode ser recusada pela gravação.
- Limite de `dueRules` (5.600) é por tarefa; a prévia acusa o excesso.
- Qualquer erro → a prévia mostra tudo e **não deixa confirmar**. Sem erros e com pelo menos 1 item a
  criar → botão "Importar N tarefas e M OS".

### Resultado calculado (prévia)

Para cada tarefa recorrente válida, a prévia mostra a próxima geração calculada com as funções de
`recurrence-dates.ts` e o calendário de feriados do escritório (`loadHolidaySet`), igual à "Próximas
gerações" da tela: vencimento, competência, data de criação e meta interna. Com Vencimento local, uma
linha por local listado + "demais locais" (ou "demais locais: sem tarefa" se "Só para os locais
listados"). Semanal: mostra a próxima semana (`computeCompetencesToGenerate` /
`computeWeeklyCompetencesInMonth` + `computeDueDate`). O cálculo é o da API (`recurrence-dates.ts`:
mensal/trimestral/anual por `computeNextDueMonth`, `computeDueDateFromMonth`,
`computeCompetenceFromDueMonth`, `computeTargetDate`), não a cópia do navegador
(`apps/web/src/pages/app/settings/recurringPreview.ts`, que não cobre semanal nem locais); teste
garante que a prévia bate com o cálculo que gera as tarefas. Aviso (não erro) quando a tarefa nasceria depois do próprio vencimento — mesmo aviso que a
tela dá para "mesmo mês do vencimento".

### Confirmação

- `POST .../:id/confirm`: só da prévia em estado PREVIEW, do mesmo escritório, não expirada.
- Revalida o conteúdo guardado contra o banco **agora** (nomes existentes, departamentos, tipos do
  robô, cidades). Se o resultado mudou (algo virou "já existe" ou erro) → **409**, nada gravado, a
  prévia é atualizada e a tela mostra a nova versão para conferir de novo.
- Tudo numa transação interativa, que começa com `pg_advisory_xact_lock` por escritório (a mesma
  chave que a criação **e a edição** manual de tarefa recorrente e de modelo de OS passam a pegar, já
  que editar pode renomear): assim nem a tela nem outra importação criam ou renomeiam para um nome igual
  entre a revalidação e a gravação (`title`/`name` não têm índice único). Dentro dela: revalidação (asserções com `tx`) e gravação de templates (com dueRules e
  documentos) e modelos de OS pelas mesmas funções da tela, adaptadas para receber `tx` (pré-requisito
  acima: gravação **e** asserções). Qualquer falha → rollback, prévia continua PREVIEW, erro claro.
- Ao terminar: status IMPORTED, contagens e a lista do que foi criado (ids e nomes) gravadas; evento na
  trilha de auditoria (`recordAudit`) com quem, arquivo, hash e contagens.
- Duplo clique / duas confirmações simultâneas: a segunda recebe 409 (trava na linha da importação,
  `FOR UPDATE`, e checagem de status dentro da transação).

### Histórico

Lista das importações do escritório (mais recentes primeiro): data, quem, arquivo, situação (Prévia /
Importada / Expirada), quantas tarefas e OS criadas, quantas puladas. Abrir uma importada mostra o que
foi criado, com link para cada tarefa/OS.

Prévia não confirmada expira em 7 dias (não pode mais ser confirmada; fica no histórico como
"Expirada"). Nada aqui é dado pessoal, então não há limpeza obrigatória; o conteúdo da prévia
(`payload`) é apagado da prévia expirada; o `preview` fica (é o que o histórico mostra).

## Modelagem

Nova tabela `template_imports` (migration aditiva):

- `id`, `organizationId` (FK Cascade, índice com `createdAt`), `createdById` (FK SetNull),
  `confirmedById` (FK SetNull), `fileName`, `fileSha256`, `status` (enum `TemplateImportStatus`:
  PREVIEW, IMPORTED, EXPIRED — expiração pode ser calculada na leitura em vez de gravada; decisão do
  builder), `payload` Json (conteúdo normalizado das 4 abas, pronto para gravar), `preview` Json
  (resultado por aba/linha: ok / pulada / erro com coluna e mensagem, e o resultado calculado),
  contagens (`recurringToCreate`, `osToCreate`, `skipped`, `errors`), `result` Json (ids/nomes criados),
  `createdAt`, `confirmedAt`.

Sem tabela de linhas (dezenas de linhas cabem no Json).

## Telas (web)

- Botão **"Importar planilha"** em Configurações › Tarefas recorrentes e em Modelos de OS (só
  ORG_ADMIN), levando à mesma página.
- Página: mesmo fluxo e componentes da importação de clientes — passo 1 "Baixar modelo", passo 2
  enviar, passo 3 prévia, confirmar. Prévia organizada por aba (Recorrentes, OS, Vencimento local,
  Documentos), com contadores (a criar / puladas / erros) e cada erro com aba, linha e coluna. Na aba
  Recorrentes, o resultado calculado de cada tarefa.
- Histórico abaixo (ou aba), como na de clientes.
- Guia de ajuda: `apps/docs/src/content/docs/escritorio/importar-tarefas-e-os.md`, no padrão de
  `importar-clientes.md`.

## Segurança e regras

- Isolamento por `organizationId` em tudo (prévia, confirmação, histórico, abrir importação por id,
  listas do modelo); teste com dois escritórios cobrindo cada rota.
- Teto de 500 caracteres por célula de texto; acima → erro na linha.
- Leitura da planilha pelo mesmo leitor isolado e guardas da importação de clientes
  (`client-imports/read-sheet*`, `xlsx-guard.ts`), mesmos limites de tamanho de arquivo; limites de
  linhas por aba (sugestão: 500 Recorrentes, 500 OS, 6.000 Vencimento local, 5.000 Documentos —
  ajustar ao que o schema da tela já aceita).
- Textos gravados no .xlsx do modelo como texto (sem fórmula) — o mesmo cuidado de `safeCellText`.
- Rota de upload com rate limit; multipart com limite de tamanho.
- Catálogo da API (`apps/api/src/api-docs/`), `audit:routes`, `docs:api` e `docs/SPEC.md` no mesmo
  commit das rotas (regra do projeto). Rotas declaram `roles: ['ORG_ADMIN']`.

## Decisões do autor (conferir)

- Somente ORG_ADMIN importa (mesmo papel da criação na tela).
- Tipo do robô identificado pelo rótulo `CÓDIGO – Nome` (com "(do escritório)" no caso de código igual
  a um global).
- Trava por escritório (`pg_advisory_xact_lock`) na confirmação e na criação/edição manual, contra
  nome duplicado por corrida.
- "É guia de pagamento" = Sim ou "Tipo do robô" preenchido numa linha "Pedido ao cliente" → **erro** de
  linha (não ignorado em silêncio).
- Teto de 500 caracteres por célula de texto (nomes de tarefa/OS limitados ainda pelos schemas, ex.: OS
  120), para o `payload` do histórico não crescer sem limite.
- Nome de tarefa recorrente igual ao de um modelo de OS já cadastrado (ou o contrário) também conta como
  "já existe, será pulada" (nomes únicos entre os dois tipos).
- Nome único entre Recorrentes e OS juntas.
- Comparação de nomes sem diferença de maiúsculas/acentos, também contra os já cadastrados.
- Prévia expira em 7 dias.
- Evento na trilha de auditoria além do histórico (prova imutável).
- Na revalidação da confirmação, qualquer diferença → 409 e nova prévia (não grava "o que der").

## Deixado para o builder

- Nomes de rotas/arquivos (seguir o padrão `client-imports`), forma exata do `payload`/`preview`.
- Como reaproveitar a criação dos services de templates e modelos de OS dentro de uma transação externa
  (extrair a parte que grava para receber `tx`, sem mudar o comportamento da tela).
- Lista suspensa da coluna "Tarefa ou OS" (Documentos) e "Tarefa" (Vencimento local): fazer se o
  Excel permitir referenciar os nomes das outras abas de forma simples; senão, texto livre conferido
  na prévia.
- Testes: validação de cada regra acima (casos de borda), confirmação tudo-ou-nada (falha no meio →
  nada gravado), 409 por mudança no banco e por confirmação dupla, isolamento entre escritórios, papel
  (gerente/membro recebem 403), cálculo da prévia batendo com `recurrence-dates`. E2E do fluxo feliz.
