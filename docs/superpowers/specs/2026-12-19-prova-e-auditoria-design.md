# Prova e auditoria — desenho

Data: 2026-12-19. Decisões do Max nesta conversa; o que está marcado **(decisão técnica)** é escolha minha, justificada, que o Max pode revisar.

## Por que

O escritório contábil precisa provar, anos depois, quem fez o quê, quando e em qual cliente — numa pendência de
competência antiga, numa cobrança contestada ou numa disputa interna. Hoje:

- `DELETE /tasks/:id` (admin/gerente) apaga a tarefa e, em cascata, histórico, comentários, anexos (registros),
  entregas, aprovações, pausas, pedidos de documento, dependências, documentos recebidos e avisos internos. Não
  fica registro de quem excluiu. Só é recusado quando há protocolo.
- "Desconsiderar" (status `DISREGARDED`) não pede motivo, e qualquer pessoa que pode mexer na tarefa também a
  "reconsidera" sem registro de motivo.
- Fora da tarefa (clientes, equipe, permissões, configuração de avisos, feriados, recorrências) não existe registro
  de quem mudou o quê.

O sistema vai a 100–200 escritórios com centenas de clientes cada. A decisão é por qualidade, não por menos trabalho.

## Princípio (decisão do Max)

**O que tem história não se apaga: se desconsidera, arquiva ou desativa.** Isso vale para todos, inclusive o Master.
A trilha de auditoria é **somente leitura** para o admin do escritório e para o Master. **Ninguém altera ou apaga um
registro**, porque o admin pode ser justamente quem quer "se limpar". Referência: Gestta e Nibo trabalham assim.

## Objetivos

1. Tarefa com qualquer história nunca é apagada. Tarefa "virgem" pode ser excluída, e a exclusão fica registrada.
2. Desconsiderar exige motivo. Reconsiderar exige motivo e **só o admin** pode. As duas ações ficam no histórico da
   tarefa e na trilha.
3. Trilha de auditoria central, que só recebe registros, à prova de alteração e verificável.
4. A mesma regra para as outras exclusões do sistema.
5. Telas de consulta da trilha: admin (o próprio escritório) e Master (todos os escritórios).

## Fora do escopo (não objetivos)

- Lixeira e restauração: não há exclusão de coisa com história, então não há o que restaurar.
- Prova do lado do cliente: os protocolos já registram enviado, visualizado e baixado, com IP e navegador
  (`ProtocolEvent`). Não muda.
- O que acontece com os dados quando um escritório encerra o contrato (LGPD, exportação, prazo legal). É uma
  decisão futura do Max. Até lá, nada é apagado.
- Particionar `task_history` e `notification_logs`: entra como entrega separada, depende do experimento descrito em
  "Escala", e não bloqueia o resto.

## Anti-objetivos (o que faria isto falhar mesmo "funcionando")

- Um registro da trilha que possa ser editado ou apagado por qualquer caminho do sistema.
- Uma ação sensível concluída sem o registro correspondente, ou um registro de ação que não aconteceu. O registro é
  gravado na **mesma transação** da ação.
- Uma regra que trave o trabalho normal do escritório, como pedir motivo para mover uma tarefa entre etapas comuns.
- Um admin de um escritório vendo a trilha de outro.

---

## Parte 1 — Tarefa: excluir, desconsiderar, reconsiderar

### Tarefa "virgem" (pode ser excluída)

Uma função única, `isTaskPristine(taskId)`, substitui as checagens parecidas que já existem em `regenerate`
(recurring-templates) e no cancelamento de solicitação (requests). A tarefa é virgem quando **não** tem nenhum destes:

- histórico feito por pessoa (`actorType` `user` ou `client`) além de `created`: qualquer `moved_to`,
  `status_changed`, `assigned_to`, edição etc. **(decisão técnica)** Entradas do sistema (`actorType = system`) não
  contam. Hoje elas são a geração recorrente que já nasce `BLOCKED` esperando documento e a pausa automática da OS
  que espera o cliente;
- comentário (mesmo removido), anexo (mesmo removido), entrega **feita** (`deliveredAt` preenchido; a entrega
  configurada vazia nasce com a tarefa), aprovação, protocolo, pausa iniciada por pessoa;
- pedido de documento respondido ou documento recebido;
- dependência (depender de outra tarefa ou ter outra tarefa dependendo dela);
- aviso enviado ao cliente sobre ela (`notification_logs` com o `taskId` e status enviado).

**(decisão técnica)** Pedido de documento *configurado* pelo modelo, mas ainda não respondido, não tira a
virgindade: ele nasce com a tarefa. O cancelamento de solicitação, que hoje conta pedidos configurados, passa a usar a
mesma função.

**(decisão técnica)** A checagem e a exclusão acontecem na mesma transação interativa, com
`SELECT ... FOR UPDATE` na tarefa. Assim, um comentário ou aviso que chegue entre "conferi" e "apaguei" não é
apagado junto. A checagem em `notification_logs` usa um índice novo em `taskId` (migration aditiva): a tabela vai
ter dezenas de milhões de linhas.

`DELETE /tasks/:id`:
- Tarefa virgem → exclui e grava na trilha `task.deleted` com uma cópia da tarefa (título, cliente, quadro, etapa,
  vencimento, responsável, competência, origem recorrente) e quem excluiu.
- Tarefa com história → **409** `"Essa tarefa já tem histórico e não pode ser excluída. Use Desconsiderar."`
- Papéis: os mesmos de hoje (admin e gerente, dentro do escopo).

A API passa a devolver `canDelete: boolean` no detalhe da tarefa, para a tela só oferecer "Excluir" quando ele vale.

**Outros caminhos que apagam tarefa** (todos passam pela mesma regra):
- `regenerate` (recurring-templates): sai da transação em array para uma transação interativa, com o mesmo
  `FOR UPDATE` + `isTaskPristine` + exclusão, e registra `task.regenerated` com cópia.
- Rollback da criação de OS (`os.service.ts`, `board.delete` quando a criação falha): apaga só o que acabou de criar
  na mesma requisição. Continua como está.
- **(decisão técnica)** A FK `Task → Column` passa de `Cascade` para `Restrict`. `Column → Board` continua em
  `Cascade`; `Board → Organization` já é `Restrict` e não muda. Com isso, apagar coluna, quadro ou escritório que
  tenha qualquer tarefa falha no banco, em vez de levar a tarefa junto. Impacto conferido:
  - o rollback da criação de OS apaga um quadro cuja transação de OS já foi desfeita, sem tarefas: continua
    funcionando. O `catch` desse rollback passa a cobrir só a transação que cria as OS, e não o que roda depois do
    commit (`afterOSCreated`), para nunca tentar apagar um quadro que já tem tarefas;
  - o rollback do cadastro de escritório (`organizations.service.ts`) acontece antes de existir qualquer tarefa:
    continua funcionando;
  - a limpeza dos testes já apaga as tarefas antes das colunas: continua funcionando.

  A mudança troca a constraint de FK na migration, sem mexer em dado.

### Desconsiderar

- Quem: quem hoje pode mudar o status da tarefa (mesmo escopo e papéis).
- Exige `reason` com 5 a 500 caracteres **(decisão técnica: tamanho)**.
- Grava no histórico da tarefa: `status_changed` para `DISREGARDED`, com o motivo. A coluna nova `TaskHistory.reason`
  é opcional, então a migration é aditiva.
- Grava na trilha: `task.disregarded`.
- Os três caminhos de hoje passam pela mesma regra:
  1. `PATCH /tasks/:id` com `status: 'DISREGARDED'` → exige `reason` no corpo.
  2. Mover para uma coluna com `statusEffect = DISREGARDED`, pelo arrastar ou pelo `columnId` do PATCH → exige
     `reason`. Na tela, soltar a tarefa nessa coluna abre o pedido de motivo antes de gravar. Cancelar devolve o
     cartão ao lugar.
  3. Cancelamento de solicitação (requests) → o motivo é o da solicitação; quando ela não tiver motivo, o texto fixo
     `"Solicitação cancelada"`.

### Reconsiderar (só admin)

- Tirar uma tarefa de `DISREGARDED`, por qualquer caminho (PATCH de status, mover para outra coluna), é
  "reconsiderar".
- **Só `ORG_ADMIN`.** Gerente e colaborador recebem **403** `"Só o administrador pode reconsiderar uma tarefa
  desconsiderada"`. A checagem fica no service, por causa do probe de rotas, e é declarada em `roles` no catálogo da
  API.
- Exige `reason` com 5 a 500 caracteres.
- Destino:
  - Pelo arrastar, a coluna em que soltou.
  - Pelo botão "Reconsiderar" no detalhe, o status e a coluna de antes da desconsideração, lidos do último
    `status_changed` e do último `moved_to`. **(decisão técnica)** Se a coluna anterior não existir mais, vai para
    a primeira coluna com efeito `OPEN` (ou a primeira do quadro).
- Grava `status_changed` com o motivo no histórico e `task.reconsidered` na trilha.
- Na tela, a tarefa desconsiderada não pode ser arrastada para fora da coluna por quem não é admin: o cartão mostra
  um cadeado e o texto "Só o administrador reconsidera".
- O portal do cliente volta a mostrar a tarefa reconsiderada, como hoje ao mudar o status, **sem** aviso automático
  **(decisão técnica: não reavisar o cliente)**.

### Histórico da tarefa na tela

As entradas de desconsiderar e reconsiderar mostram o motivo: "Desconsiderada por Fulano — motivo: …".

---

## Parte 2 — Trilha de auditoria

### Modelo **(decisão técnica)**

A tabela fica num schema próprio do Postgres, `audit`, fora do schema que o Prisma gerencia. Isso permite usar
recursos que o Prisma não modela: particionamento por mês, gatilhos e função de gravação. É gravada e lida por um
módulo só, `src/modules/audit/`, com SQL parametrizado e tipos validados por Zod na leitura.

`audit.events`, particionada por mês em `created_at`:

| coluna | tipo | |
|---|---|---|
| `id` | uuid | |
| `organization_id` | text, nulo para eventos do Master sem escritório | |
| `seq` | bigint | sequência por escritório (1, 2, 3…), sem buracos |
| `created_at` | timestamptz | hora do banco, nunca a do app |
| `actor_type` | `user` \| `client_user` \| `master` \| `system` | |
| `actor_id`, `actor_name`, `actor_role` | text | nome e papel **no momento** da ação |
| `ip`, `user_agent` | text | |
| `action` | text | ex.: `task.disregarded` (catálogo abaixo) |
| `entity_type`, `entity_id` | text | |
| `client_id` | text, nulo | para filtrar por cliente |
| `summary` | text | frase pt-BR pronta para a tela |
| `reason` | text, nulo | |
| `changes` | jsonb, nulo | `{ campo: [antes, depois] }`, só os campos que mudaram; dados sensíveis (senha, token) nunca entram |
| `snapshot` | jsonb, nulo | cópia do que foi excluído |
| `prev_hash`, `hash` | bytea | corrente |

PK `(created_at, id)`. Índices: `(organization_id, created_at)`, `(organization_id, client_id, created_at)`,
`(organization_id, actor_id, created_at)`, `(organization_id, action, created_at)` e `(organization_id, seq, created_at)` único.
O índice único inclui `created_at` por exigência do particionamento.

### Gravação: função no banco

`audit.append(...)` em plpgsql:
- pega `pg_advisory_xact_lock` do escritório, o que serializa as gravações dele;
- lê `seq` e `hash` do último registro do escritório;
- calcula `hash = sha256(prev_hash || conteúdo canônico)`, com a função nativa `sha256()` do Postgres 11+ (o
  ambiente é Postgres 16);
- insere.

O app chama `audit.append` pelo `$executeRaw` **dentro da mesma transação da ação, como a última instrução dela**. Isso funciona nas transações em
array e nas interativas do Prisma. O serviço do app expõe `recordAudit(db, event)` com tipos fortes por `action`.

Concorrência:
- O lock é por escritório e dura até o fim da transação. Escritórios diferentes não esperam um pelo outro.
- **Regra: `append` é sempre a última instrução da transação.** Assim o lock é segurado só pelo tempo do commit,
  e nunca enquanto a ação ainda trava linhas de negócio, o que evita espera longa e deadlock.
- Operações em lote (importação de clientes, envio de convites em lote) gravam **um** evento de resumo ao final,
  numa transação curta própria, depois do lote.
- A função define `lock_timeout` local de 5 s. Se estourar, a ação inteira falha e é desfeita, e o usuário tenta
  de novo. Ação sem registro nunca é gravada.
- Eventos sem escritório (Master, sistema) usam uma corrente própria, com chave de lock fixa.
- `seq` e `prev_hash` são lidos sob o lock. O índice único `(organization_id, seq, created_at)` não garante
  unicidade entre partições; quem garante é o lock. Um buraco ou duplicata em `seq` é detectado pela verificação.
- O hash é calculado **no banco, dentro da função**, sobre os valores como gravados (`jsonb` normalizado pelo
  próprio Postgres, `timestamptz` em UTC com microssegundos), nunca no app. Um teste garante que recalcular dá o
  mesmo hash.

### Imutável

- O gatilho `BEFORE UPDATE OR DELETE` em `audit.events` lança erro sempre. `TRUNCATE` também é bloqueado, por gatilho
  de `TRUNCATE`.
- Nenhuma rota da API altera ou apaga registros.
- A corrente mostra o que o gatilho não impede: alguém com acesso de dono ao banco, que desliga o gatilho, edita um
  registro e religa. A verificação recalcula os hashes de um escritório e aponta o primeiro `seq` em que a corrente
  quebra, ou um buraco no `seq`.
- **Limite:** quem é dono do banco também pode reescrever a corrente inteira e recalcular tudo. Para isso virar
  detectável, o sistema deixa de ser dono do banco e passa a existir uma âncora fora dele (ver "Proteção contra
  acesso ao banco").

**(decisão técnica)** A verificação roda:
- sob demanda, na tela do Master e por comando (`pnpm --filter api audit:verify --org <id>`);
- semanalmente no worker, que loga `audit chain broken` com o escritório e o `seq` quando falha.

### Partições

- A migration cria as partições do mês atual até 3 meses à frente, mais uma partição `DEFAULT` de segurança.
- Um cron no worker cria todo mês as partições dos 3 meses seguintes, com operação idempotente.
- Partição antiga nunca é removida, por decisão do Max de guardar para sempre.

### O que entra na trilha (catálogo inicial)

| Área | Ações |
|---|---|
| Tarefa | `task.deleted` (com cópia), `task.disregarded`, `task.reconsidered`, `task.due_date_changed`, `task.assignee_changed`, `task.department_changed` |
| Cliente | `client.created`, `client.updated` (campos), `client.deactivated`, `client.reactivated`, `client.imported` (importação: quantos, arquivo) |
| Equipe | `user.created`, `user.role_changed`, `user.departments_changed`, `user.deactivated`, `user.reactivated`, `user.password_reset_by_admin`, `user.invite_sent` |
| Portal | `client_user.created`, `client_user.access_changed`, `client_user.deactivated`, `client_user.invite_sent`, `client_user.invites_bulk_sent` |
| Acesso | `auth.login`, `auth.login_failed` só para conta existente (vai para a corrente do escritório dela), `auth.logout_all` (sessões encerradas). **(decisão técnica)** Tentativa com e-mail que não existe fica só no log do servidor: não tem escritório e serviria para encher a trilha. O rate limit de login já existente vale |
| Configuração | avisos (modelos e config), feriados, departamentos, motivos de atraso, recorrências (modelo e vínculo de cliente), modelos de OS/processo (arquivar), regras de vencimento |
| Documentos | `attachment.removed`, `protocol.cancelled`, `protocol.amount_changed` (espelho do `ProtocolEvent`, para a busca central) |
| Master | planos, mudança de plano e status de assinatura de escritório, criação e suspensão de escritório |

Na primeira entrega, cada ação do catálogo precisa de um teste que faça a ação pela API e encontre o registro com
ator, escritório, cliente e mudanças corretos. **(decisão técnica)** Leitura (ver uma tela, abrir uma tarefa) não
entra: o volume é alto e não serve de prova de ação.

### Consulta

- `GET /audit` (`ORG_ADMIN`): só o próprio escritório. Filtros: período (obrigatório, até 12 meses por consulta),
  cliente, pessoa, ação ou área, texto no resumo. Paginação por cursor `(created_at, id)`, 50 por página.
- `GET /master/audit` (`MASTER`): os mesmos filtros e mais o escritório, e o resultado da verificação da corrente.
- `GET /audit/export` (`ORG_ADMIN`): planilha com o filtro atual, até 50.000 linhas. A própria exportação gera
  `audit.exported`.
- Gerente, colaborador e cliente: **403**.

### Telas

- **Admin:** "Configurações → Auditoria". Uma lista cronológica (data e hora, pessoa, ação, cliente, resumo,
  motivo). Abrir um item mostra "antes → depois" campo a campo, ou a cópia da tarefa excluída. Filtros no topo e
  botão "Exportar".
- **Master:** a mesma lista, com filtro por escritório e um selo "Corrente íntegra / quebrada em #seq" por
  escritório.

---

## Parte 3 — As outras exclusões

| Rota | Hoje | Passa a ser |
|---|---|---|
| `DELETE /tasks/:id/attachments/:id` | registro já é lógico (`deletedAt`), mas **o arquivo é apagado do B2** | o arquivo deixa de ser apagado (ver "Arquivos removidos" abaixo); registra `attachment.removed` |
| `DELETE /holidays/:id` | apaga | apaga e registra `holiday.deleted` com cópia. O feriado não tem história própria; o vencimento das tarefas já calculadas não muda |
| `DELETE /departments/:id` | apaga | **arquiva** (`archivedAt`, migration aditiva): sai das listas e dos seletores, continua nos registros antigos, registra `department.archived`. O modelo atual não sabe se um departamento "já teve" vínculo (os vínculos são apagados), então apagar nunca é seguro |
| `DELETE /recurring-templates/:id` | apaga se não houver vínculo | recusa se o modelo já gerou alguma tarefa; senão apaga e registra |
| `DELETE /recurring-templates/:id/assignments/:id` | tira o cliente | continua; registra `recurring.client_removed`. As tarefas já geradas ficam |
| `DELETE /notifications/templates/...`, `/config/sla-sound` | volta ao padrão | continua; registra com o texto anterior |
| `DELETE /delay-reasons/:id` | desativa se usado, senão apaga | continua; registra |
| Comentários, clientes, usuários, planos, modelos | já são lógicos | só passam a registrar na trilha |

---

### Arquivos removidos (confirmado pelo Max)

Hoje, quatro caminhos apagam o arquivo do B2 e deixam só o registro:
- anexo removido;
- documento recusado na aprovação (`approvals.service.ts`);
- arquivo substituído na reentrega de protocolo (`protocol-from-deliverable.ts`);
- arquivo removido pelo cliente no portal.

Um registro sem o arquivo não serve de prova. Por isso, o arquivo nunca é apagado nesses caminhos e só o admin pode
abri-lo, pelo histórico da tarefa ou pela trilha.
- A remoção de anexo passa a ser só lógica. Hoje o sistema apaga do B2 antes de gravar no banco, sem atomicidade;
  isso deixa de existir.
- A abertura gera `attachment.removed_viewed`. É a **única leitura** que entra na trilha, porque abrir um arquivo
  removido é uma ação sobre prova.
- Custo: o B2 cobra cerca de US$ 6 por TB por mês. Guardar para sempre cresce com o volume de documentos, e o custo
  entra no acompanhamento mensal do Master.
- Continuam apagando, porque não são prova:
  - a troca do som de alerta (`notifications.service.ts`);
  - o upload órfão do robô quando a gravação falha (`document-reader.service.ts`);
  - o upload que a aprovação recusou gravar (`withStoredFile` em `approvals.service.ts`), porque o arquivo nunca
    chegou a virar registro.

Fica como está o cron `document-reader-purge`, que apaga em 30 dias os PDFs que o robô leu e recusou. Esses PDFs não
viraram documento de cliente nem de tarefa. **(decisão técnica)** Cada limpeza passa a registrar `system.purge` na
trilha, com quantos arquivos e de quais datas.

## Escala

Estimativa, com 150 escritórios × 300 clientes × ~10 obrigações por mês: ~450 mil tarefas por mês, ~30 milhões de
linhas de histórico por ano, e a trilha na mesma ordem de grandeza. Guardando tudo para sempre:

- `audit.events` nasce particionada (Parte 2).
- `task_history` e `notification_logs`: **entrega separada**. Antes dela, um experimento descartável responde se o
  Prisma 6 convive com uma tabela particionada em `public` com as partições em outro schema: `migrate dev` sem
  tentar apagar partições, `migrate diff` sem divergência, consultas normais. Se conviver, convertemos enquanto as
  tabelas são pequenas (cópia em lotes e troca). Se não, a alternativa é mover a tabela para o schema `audit` com
  acesso por SQL, e decidimos com o resultado em mãos.

**Portão da Entrega 1 (bloqueante):** antes de escrever a migration, um experimento descartável confirma que um
schema `audit` criado pelo SQL de uma migration:
- não faz o `migrate dev` propor apagá-lo nem gerar divergência;
- deixa o `migrate diff` vazio;
- deixa o `migrate deploy` passar limpo num banco com dados.

Plano B, se não passar: ligar o recurso de vários schemas do Prisma (`schemas = ["public", "audit"]`), modelar
`audit.events` só para o Prisma conhecer a tabela (todo acesso continua pelo módulo `audit`) e criar particionamento,
partições, função e gatilhos no SQL da migration. O plano registra qual caminho passou.

### Proteção contra acesso ao banco (confirmado pelo Max)

- **Usuário de banco separado:** o sistema usa um usuário que não é dono das tabelas. Na trilha, ele só tem
  `INSERT`/`SELECT` (pela função) e não consegue desligar o gatilho, apagar partição nem alterar a tabela. As
  migrations usam o usuário dono, numa variável própria no entrypoint. O Max cria o usuário no Postgres do Dokploy.
- **Âncora externa diária:** o worker grava o `seq` e o hash do último registro de cada escritório num bucket B2 com
  bloqueio de objeto (modo compliance, que nem o dono da conta apaga antes do prazo). Reescrever a corrente passa a
  ser detectável comparando com a âncora.

### Dados pessoais na trilha (confirmado pelo Max)

CPF/CNPJ, e-mail, telefone, IP e as cópias de tarefa são cifrados com uma chave por escritório. As chaves
ficam guardadas cifradas com a `ENCRYPTION_KEY` (o `lib/encryption.ts` volta a ter uso). O hash é calculado sobre o
texto cifrado. Destruir a chave de um escritório torna esses dados ilegíveis sem quebrar a corrente, o que deixa a
porta aberta para LGPD e encerramento de contrato sem decidir isso agora.

### Armazenamento por escritório (decisão do Max — projeto seguinte)

Fica fora desta fase. É o próximo projeto, logo depois da Entrega 1, e o que ficou decidido é:
- **Um bucket de arquivos, com uma pasta por escritório,** pelo id do escritório (`<organizationId>/...`), porque o
  nome curto (slug) pode mudar. Um bucket por escritório foi descartado: o B2 limita a 100 buckets por conta.
- **Uma chave do B2 por escritório,** restrita à pasta dele (`namePrefix` = `<organizationId>/`, sempre com a barra
  final). É criada pela API quando o Master
  cadastra o escritório e guardada cifrada. Um bug ou uma chave vazada alcança só um escritório.
- **Troca automática das chaves** por job:
  1. cria a chave nova;
  2. passa a usá-la;
  3. apaga a antiga só depois de uma espera maior ou igual ao maior prazo de link assinado emitido (hoje 3600 s).
  O projeto confirma que o B2 não limita a quantidade de chaves ativas por conta; a documentação só cita um teto de
  criações.
- **A chave com poder de criar chaves** fica separada e é usada só no cadastro e na troca.
- **Arquivos existentes** (`<pasta>/<slug>/...`) são copiados dentro do B2 para a nova estrutura, e as chaves no
  banco são atualizadas em lotes.
- **Código de cada arquivo:** o sha256 é calculado no envio e entra na trilha, o que prova que o arquivo não foi
  trocado nem sumiu.
- **A âncora da trilha** fica num bucket próprio da AutoHubs, com bloqueio de objeto, fora do alcance dos
  escritórios.

## Restrições

- Produção com clientes. Migrations só aditivas no `public`; o schema `audit` é novo.
- As migrations rodam sozinhas no entrypoint (`migrate deploy`). A função, o gatilho e as partições vão no SQL da
  migration.
- Regras do projeto: Zod em toda entrada, AppError, Prisma só em services (o módulo de auditoria é o único lugar com
  SQL da trilha), escopo por `organizationId`, catálogo da API e SPEC atualizados no mesmo commit, e2e quando a tela
  mudar.
- `TaskHistory` continua com `onDelete: Cascade`, que agora só age sobre tarefa virgem.

## Entregas (cada uma na sua branch, com merge aprovado pelo Max)

1. **Tarefa e base da trilha:** portão do experimento com o schema `audit` → schema `audit` + função + gatilhos +
   partições + `recordAudit`; FK `Task → Column` em `Restrict`; índice em
   `notification_logs.taskId`;
   `isTaskPristine`; excluir, desconsiderar e reconsiderar com motivo nos três caminhos; telas da tarefa (motivo,
   cadeado, "Excluir" só quando `canDelete`).
2. **Cobertura da trilha:** o restante do catálogo (cliente, equipe, portal, acesso, configuração, documentos,
   Master), as outras exclusões (Parte 3) e os arquivos removidos guardados; usuário de banco separado, âncora
   externa e cifragem dos dados pessoais.
3. **Consulta:** `GET /audit`, exportação, telas Auditoria (admin) e Master, verificação da corrente (comando, cron e
   selo).
4. **Escala:** o experimento e, conforme o resultado, o particionamento de `task_history` e `notification_logs`.
5. **Armazenamento por escritório:** desenho próprio, a partir da seção "Armazenamento por escritório".

## Fica para quem constrói

- Nomes de arquivos e funções além dos citados, e a organização interna do módulo `audit`.
- O formato canônico exato do conteúdo que entra no hash. Precisa ser estável, documentado e ter teste que garanta
  que o mesmo registro sempre gera o mesmo hash.
- Textos de tela além dos citados, seguindo o tom do app.
- Como mostrar "antes → depois" para cada tipo de campo.
