# Geração por vencimento, entregas 1 e 2 — plano de implementação

> **Para quem executa:** SUB-SKILL OBRIGATÓRIA: superpowers:executing-plans (execução nativa) ou superpowers:subagent-driven-development. Marcar cada passo ao concluir.

**Objetivo:** toda recorrente devida nasce uma única vez, pelo mês de vencimento, com vínculo e geração em lote e um só aviso por cliente.

**Arquitetura:** uma função pura diz quais ocorrências são devidas; um motor único cria uma ocorrência por transação; conferência diária, geração à mão e lote usam os dois. Lote e aviso devido ficam no Postgres; a fila só dispara.

**Spec:** `docs/superpowers/specs/2026-12-24-geracao-por-vencimento-design.md` (o desenho vence este plano).

A entrega 3 (limpar, ajustar, desconsiderar) tem plano próprio, escrito depois desta. Exceção: a troca numa transação só do "Regenerar" atual entra aqui (Tarefa 3), porque hoje perde tarefa.

## Restrições globais
- TDD, Zod nas entradas, `AppError`, Prisma só em services, toda consulta com `organizationId`; sem `any`/`as unknown`; log com `error: err.name`.
- Migration só aditiva; colunas antigas ficam (`generationMonthOffset`, `generationDayOfPeriod`). Rota mudou: catálogo `api-docs`, `audit:routes`, `docs:api` e SPEC no mesmo commit.
- "Hoje" é sempre `startOfTodayInBRT`. Dia do escritório 1–28, padrão 20. Antecedência extra 0–6. Meses aceitos: 12 atrás a 12 à frente.
- Vincular, gerar, dispensar e mudar a regra: só ORG_ADMIN, com `checkSubscription`.
- Não mesclar nem subir sem o ok do Max. 1 e 2 vão juntas para produção.

## Decisões deste plano
- **Período em texto** (`2027-02`, `2027-W05`): em 01/02/2027 a semana e o mês teriam a mesma data.
- **Troca do índice único:** sai o de competência, entra o de período. Deixar o antigo recusaria dois vencimentos legítimos com a mesma competência.
- **Aviso devido** (`noticeDueAt` no registro da geração) gravado com a tarefa: worker que cai antes de avisar retoma.
- **Rotas antigas de lote** (`bulk-generate`) ficam uma entrega, usando o motor novo, para abas abertas durante o deploy.

## Foco da revisão
- Tarefa em dobro: dois workers, lote + conferência, retomada de lote, troca de periodicidade.
- Tarefa que some: regenerar que falha, dia perdido, virada em produção, escritório que volta de suspensão.
- Aviso em dobro, a mais ou para departamento errado; e-mail de documento que hoje sai e deixaria de sair.
- Escritório A vinculando, gerando ou lendo lote de B (`clientIds`, `templateIds`, `batchId`).
- Virada de mês, semana entre dois meses, fim de semana e UTC × Brasília.

---

## Entrega 1 — geração sem falha

### Tarefa 1: Migrations
**Arquivos:** `apps/api/prisma/schema.prisma`; migrations `generation_status_skipped` (só o valor do enum) e `recurring_due_period`; teste em `recurring-templates/due-period-migration.test.ts`.
**Produz:** `Organization.recurringGenerationDay Int @default(20)`; `RecurringTaskTemplate.extraLeadMonths Int @default(0)` e `generationDayOfPeriod @default(20)`; `RecurringTaskAssignment.startMonth DateTime` (padrão: 1º dia do mês atual); em `RecurringGenerationLog`: `duePeriod String?`, `noticeDueAt DateTime?`, `failureNotifiedAt DateTime?`, `updatedAt`, `@@unique([templateId, clientId, duePeriod])`; `GenerationStatus.SKIPPED`.
- [ ] Teste do preenchimento com SQL da migration sobre linhas montadas: vencimento 10/02 → `2027-02`; 31/01 adiado para 01/02 → `2027-01`; semanal → semana ISO; log sem tarefa usa competência + "Refere-se a"; dois logs no mesmo período → o mais antigo com tarefa fica com o período, o outro com `NULL`; `generationMonthOffset` 3 → antecedência 2, 0 e 1 → 0; `startMonth` dos vínculos = primeiro mês ainda não aberto no dia da migration, somada a antecedência.
- [ ] Ver falhar; escrever com `--create-only`; aplicar em dev e teste; `db-migration-checker`; commit.

### Tarefa 2: Ocorrências devidas
**Arquivos:** criar `recurring-templates/occurrences.ts` e teste. Mantém `recurrence-dates.ts` para vencimento, meta e feriado.
**Produz:** `type Occurrence = { duePeriod: string; periodStart: Date; dueMonth: Date; competence: Date }`; `occurrencesInMonth(month: Date, rules): Occurrence[]`; `openMonths(today: Date, generationDay: number, extraLeadMonths: number): Date[]`.
- [ ] Testes de `openMonths` com dia 20: 19/01 → jan; 20/01 → jan, fev; 20/01 com antecedência 2 → jan a abr; 31/12 → dez, jan; 28/02 com dia 28 → fev, mar.
- [ ] Testes de `occurrencesInMonth`: mensal dia 31 em fevereiro; trimestral fora do grupo → vazio; anual só no mês; semanal que vence sexta: a semana de 29/03/2027 vence 02/04 e pertence a abril; toda semana de 2027 aparece em exatamente um mês, para cada dia 1–7; adiar por fim de semana não muda o mês.
- [ ] Implementar; commit.

### Tarefa 3: Motor de uma ocorrência
**Arquivos:** criar `recurring-templates/generate-occurrence.ts` e teste; `recurring-templates.service.ts` passa a chamá-lo; `tasks/tasks.service.ts` (excluir); `tasks/task-pristine.ts` sem mudança.
**Produz:** `generateOccurrence(input: { organizationId; templateId; clientId; occurrence: Occurrence; allowSkipped: boolean; replaceTaskId?: string; actor?: Actor }): Promise<{ status: 'SUCCESS'; taskId } | { status: 'ALREADY_EXISTS' | 'SKIPPED' } | { status: 'FAILED'; errorMessage }>`. Não envia aviso ao cliente: grava `noticeDueAt`.
- [ ] Testes, cada um visto falhando: mudar "Refere-se a" não duplica; duas chamadas simultâneas criam uma; cliente, vínculo ou modelo inativo não gera; modelo de outro escritório → 404; excluir a tarefa deixa `SKIPPED`, `allowSkipped: false` não recria e `true` recria; desconsiderada continua `ALREADY_EXISTS`; falha avisa o admin uma vez, repetida não avisa, falha nova depois de sucesso avisa; **regenerar que falha mantém a tarefa antiga, o registro e não grava trilha**; período nulo (duplicada antiga) não atrapalha.
- [ ] Implementar com reserva do registro e criação na mesma transação; commit.

### Tarefa 4: Conferência diária e início do controle
**Arquivos:** `workers/recurring-tasks.cron.ts` e teste; criar `recurring-templates/daily-check.ts`; `clients.service.ts` (`reactivateClient`); `recurring-templates.service.ts` (`createAssignment`, `updateAssignment`, `updateTemplate`).
**Produz:** `runDailyCheck(today?: Date): Promise<{ generated: number; failed: number }>`; `resetStartMonth(tx, where, today)`.
- [ ] Testes: worker parado no dia 20 gera no 21; vínculo no dia 25 gera os meses abertos desde o início; mês antes do início não gera; mês encerrado não gera; dispensada não volta; suspenso, cancelado e carência vencida não geram, e reativado cobre os abertos; cliente, vínculo e recorrência reativados recomeçam no mês atual; trocar mensal → semanal não cria semanas em mês já aberto; erro num escritório não impede o seguinte; segunda execução no dia não cria nada; "hoje" em Brasília às 01:00 UTC.
- [ ] Implementar com uma leitura dos registros por escritório (não uma por ocorrência); commit.

### Tarefa 5: Regra geral, exceção, falhas e dispensa
**Arquivos:** `recurring-templates.schema.ts`, `.routes.ts`, `.service.ts`; `audit.types.ts`; `api-docs/work.ts`; SPEC.
**Produz:** `GET/PUT /recurring-templates/generation-rule` `{ day }`; `POST /recurring-templates/generation-rule/preview` `{ day? , templateId?, extraLeadMonths?, periodicity? }` → `{ months: string[]; tasks: number }`; `extraLeadMonths` em criar e editar; `GET /recurring-templates/missing` (meses abertos sem tarefa, sem dispensa e fora do controle automático); `POST /recurring-templates/occurrences/skip` `{ templateId, items: { clientId, duePeriod }[] }`. Trilha: `recurring.rule_changed`, `recurring.occurrence_skipped`.
- [ ] Testes: dia 0 e 29 → 400; antecedência 7 → 400; gerente → 403; escritório A não lê nem dispensa de B; prévia bate com o que a conferência cria; falha dispensada some do alerta; "faltando" lista o que a virada deixou sem gerar.
- [ ] Implementar com documentação da API no mesmo commit.

### Tarefa 6: Planilha
**Arquivos:** `template-imports/catalog-columns.ts`, `catalog-template.ts`, `validate-catalog.ts`, `catalog-dates.ts`, `template-imports.schema.ts` e testes.
- [ ] Testes: modelo novo (versão 2) sai sem "Criar a tarefa no dia" e "Do", com "Gerar com mais antecedência (Não)"; planilha versão 1 é aceita, "2 meses antes" vira antecedência 1 e o dia é ignorado com aviso; versão desconhecida continua recusada; prévia mostra a data de criação pela regra do escritório; prévia guardada antes do deploy abre sem erro.
- [ ] Implementar; commit.

### Tarefa 7: Telas da entrega 1
**Arquivos:** `RecurringTemplateForm.tsx`, `recurringPreview.ts`, `RecurringTemplates.tsx`, `FailedGenerationsAlert.tsx`, tela de clientes (desativar), `types/index.ts` e testes.
- [ ] Regra geral no topo de Tarefas recorrentes, com a prévia dos meses que abrem antes de salvar; formulário sem dia de criação, com a antecedência; alerta do painel com falhas e "faltando", com "Gerar" e "Dispensar"; ao desativar cliente, quantas tarefas ficam abertas.
- [ ] Testes de componente; screenshots claro/escuro, desktop/celular; commit.

## Entrega 2 — vincular e gerar em lote

### Tarefa 8: Tabelas do lote e do aviso
**Arquivos:** schema; migrations `recurring_notice_event` (valor do enum) e `recurring_batches`.
**Produz:** `RecurringBatch { id, organizationId, createdById?, status RUNNING|DONE, createdAt, finishedAt? }`; `RecurringBatchItem { id, batchId, templateId, clientId, duePeriod, status PENDING|CREATED|EXISTS|FAILED, taskId?, errorMessage? }` com `@@unique([batchId, templateId, clientId, duePeriod])` e `@@index([batchId, status])`; `NotificationLogTask { logId, taskId }` com chave dupla e índice em `taskId`; evento `RECURRING_TASKS_CREATED`.
- [ ] Teste de unicidade e cascata; `db-migration-checker`; commit.

### Tarefa 9: Prévia e criação do lote
**Arquivos:** criar `recurring-templates/batches.service.ts`, `batches.schema.ts` e teste; rotas; `api-docs`; SPEC.
**Produz:** `planBatch(organizationId, { templateIds?, clientIds?, months: string[], link: boolean })` → itens com `CREATE | EXISTS | SKIPPED | BLOCKED(motivo) | BORN_LATE`; `POST /recurring-templates/batches/preview`; `POST /recurring-templates/batches` → `202 { batchId }`; `GET /recurring-templates/batches/:id`.
- [ ] Testes: vincula vários clientes a uma recorrência e várias recorrências a um cliente; início = primeiro mês marcado; mês aberto desmarcado depois do início vira dispensado; departamento que não atende volta com o motivo e não vincula; vínculo já existente mantém o início; mês fora de ±12 → 400; id de outro escritório → 404 e nada gravado; vínculos, dispensas e itens na mesma transação; trilha `recurring.batch_started`.
- [ ] Implementar com `lockClients` e trava do modelo, na ordem de `createAssignment`; commit.

### Tarefa 10: Execução do lote
**Arquivos:** criar `recurring-templates/batches.queue.ts` (padrão de `pending-invites.queue.ts`) e teste; `worker.ts`.
**Produz:** `processBatchSlice(batchId, { signal }): Promise<number>`, fatias de até 50 s, um job por lote; verificador de 1 min.
- [ ] Testes: retomada depois de parar no meio não duplica; dois workers no mesmo lote; uma falha não para o lote; suspenso no meio → itens restantes falham com motivo; parada do worker respeitada; fim grava `DONE` e a trilha com os totais.
- [ ] Implementar; rotas antigas passam a usar o motor; commit.

### Tarefa 11: Um aviso por cliente
**Arquivos:** criar `recurring-templates/recurring-notices.ts` e teste; `workers/notification.worker.ts`, `notice-delivery.ts`, `lib/queue.ts` (`sendAfter?: Date`), `lib/template.ts`, `lib/default-templates.ts`, `task-pristine.ts`; tela de Mensagens e seus testes.
**Produz:** `flushRecurringNotices(organizationId, { notBefore: Date }): Promise<number>`; variáveis `taskListText`, `taskCount` no evento novo.
- [ ] Testes: cinco tarefas → uma mensagem por pessoa e canal; Folha não recebe item do Fiscal, e quem não tem item não recebe nada; documento segue só as chaves do escritório, inclusive e-mail com o da recorrência desligado; "tarefa criada" segue as duas; tarefa interna, excluída, desconsiderada ou concluída fica fora; lista vazia não envia; registro em cada tarefa e `isTaskPristine` falso em todas; repetição não reenvia WhatsApp; queda entre tarefa e aviso é retomada e não duplica; conferência das 6h envia a partir de 08:00 de Brasília, 5 s entre clientes; excluir ou regenerar antes do envio não quebra.
- [ ] Implementar; `security-auditor` sobre destinatários e isolamento; commit.

### Tarefa 12: Telas de lote
**Arquivos:** criar `components/recurring/BatchDialog.tsx`, `BatchProgress.tsx`, `ClientPicker.tsx`; `ClientForm.tsx` (aba "Tarefas recorrentes"), `RecurringTemplateManage.tsx`, `RecurringGenerationConsole.tsx` e testes.
- [ ] Os três lugares com o mesmo diálogo: escolher → prévia → confirmar → progresso → resultado. Mês atual e próximo marcados; busca, estado/cidade e "selecionar todos"; motivo de quem não pode; "já nasce vencida"; progresso volta ao reabrir a tela.
- [ ] Testes de componente; novo `e2e/flows/recurring-batch.spec.ts` (cliente novo → vincular 3 → gerar 2 meses → ver tarefas); screenshots; commit.

### Tarefa 13: Fechamento
- [ ] Guia: `tarefas-recorrentes.md`, `importar-tarefas-e-os.md`, `clientes.md`, `notificacoes.md`, `implantacao.md`.
- [ ] Ensaio da virada: banco local com dados no formato antigo, migrar, subir API/worker e conferir na tela que nada nasce sozinho e o que falta aparece.
- [ ] `tsc` nos dois apps, suíte da API, web e e2e, uma por vez; build Docker com `tramita:check`, removido depois; `code-reviewer` sobre a branch.
- [ ] Pedir o ok do Max para merge e, separado, para o push.
