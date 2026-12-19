# Prova e auditoria — Entrega 1 (tarefa e base da trilha) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Uma tarefa com história nunca mais é apagada. Desconsiderar exige motivo; reconsiderar exige motivo e só o
admin pode. Cada exclusão, regeneração, desconsideração e reconsideração fica numa trilha de auditoria que ninguém
altera, com uma corrente de hash por escritório.

**Architecture:** A trilha mora no schema Postgres `audit`, fora do que o Prisma gerencia:
- `audit.events` é particionada por mês;
- `audit.chain_heads` guarda a ponta de cada corrente;
- a função `audit.append` faz lock, `seq`, hash `sha256` e insert;
- gatilhos impedem alteração.

O app grava pela função `recordAudit(db, event)`, como última instrução da transação da ação. As regras da tarefa
ficam em `tasks.service.ts`, e o "virgem" fica numa função única, `isTaskPristine`.

**Tech Stack:** Fastify 5, Prisma 6.19, PostgreSQL 16 (plpgsql, `sha256()`), BullMQ, Vitest, React 19 + TanStack
Query + dnd-kit, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-19-prova-e-auditoria-design.md` (Partes 1 e 2, Entrega 1).

## Global Constraints

- Produção com clientes. A migration do `public` é aditiva: coluna opcional, índice, e a FK `tasks.columnId` trocada de `CASCADE` para `RESTRICT`. O schema `audit` é novo.
- As migrations rodam sozinhas no entrypoint (`prisma migrate deploy`). Tudo do schema `audit` (tabelas, partições, funções, gatilhos) vai no `migration.sql`.
- Motivo (`reason`): `z.string().trim().min(5).max(500)`.
- Mensagens exatas:
  - 409 `Essa tarefa já tem histórico e não pode ser excluída. Use Desconsiderar.`
  - 422 `Informe o motivo para desconsiderar a tarefa` (sem motivo, ou motivo inválido, ao entrar em `DISREGARDED`)
  - 422 `Informe o motivo para reconsiderar a tarefa`
  - 403 `Só o administrador pode reconsiderar uma tarefa desconsiderada`
- Na ida para `DISREGARDED`, o 422 vem antes de qualquer outra validação de status. Na saída, o 403 vem antes do 422.
- Ações da trilha nesta entrega: `task.deleted`, `task.regenerated`, `task.disregarded`, `task.reconsidered`.
- `recordAudit` é sempre a **última** instrução da transação. `lock_timeout` local de `5s`.
- A corrente sem escritório usa `chain_key = '_system'`. As correntes de escritório usam o próprio `organizationId`.
- O hash é calculado no banco por `audit.event_digest(...)`: `sha256(prev_hash || convert_to(jsonb_build_array(<todos os campos, inclusive nulos, na ordem da tabela>)::text, 'UTF8'))`. O `created_at` entra como `to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`. Para o primeiro registro, `prev_hash` é `'\x'::bytea` (bytea vazio).
- Partições: do mês atual até 3 meses à frente, mais `audit.events_default`. O cron mensal chama `audit.ensure_partitions(3)`.
- Testes da API não limpam `audit.events`: a tabela é imutável. Os testes filtram por `organization_id` da org criada no teste.
- Regras do CLAUDE.md:
  - Zod nas entradas; `AppError`; sem `any` e sem `as unknown`; pino, nunca `console.log`.
  - Rota mudou → no mesmo commit: catálogo `src/api-docs/work.ts`, `roles` quando o papel é checado no service, `pnpm --filter api audit:routes && pnpm --filter api docs:api`, e `docs/SPEC.md`.
- Nunca rodar um arquivo de teste da API com a suíte completa rodando ao mesmo tempo (o banco de teste é compartilhado). E2E e suíte da API, nunca em paralelo.

## Review Focus

1. **Outros caminhos que mudam o status:** `os-deadline.service`, `approvals.service`, `task-assume.service`, `responsibility-transfer.service`, o `assume-bulk` e o worker do robô também gravam `status` de tarefa. Nenhum deles pode tirar uma tarefa de `DISREGARDED` sem passar pela regra de reconsiderar. Teste na Task 8: `no service other than updateTask, moveTask and reconsiderTask moves a task out of DISREGARDED`, que varre o código.
2. **Reordenar na mesma coluna:** reordenar uma tarefa desconsiderada dentro da própria coluna, sem mudança de status, não pode exigir motivo nem dar 403 ao colaborador. Teste na Task 8.
3. **Motivo só com espaços:** `"     "` vira vazio depois do `trim` e dá 422, sem gravar histórico nem trilha. Teste na Task 7.
4. **Transação desfeita:** se a ação falha depois do `recordAudit`, ou o `recordAudit` falha, não sobra evento sem ação nem ação sem evento. Teste na Task 3.
5. **Reconsiderar sem coluna anterior:** quando a coluna de antes da desconsideração foi apagada ou nunca existiu (tarefa criada já desconsiderada), a tarefa vai para a primeira coluna com efeito `OPEN`; se não houver, para a primeira do quadro. Teste na Task 8.

---

### Task 1: Portão — o Prisma convive com o schema `audit`?

Experimento descartável. Nada deste task é commitado, exceto a linha no ledger e a decisão no plano.

**Files:**
- Scratch: `/tmp/claude-1000/s/668958216551/scratchpad/audit-spike/` (cópia de `apps/api/prisma/` + uma migration nova)

- [ ] **Step 1: Montar o experimento.**
  - Copiar `apps/api/prisma/` para a pasta scratch.
  - Criar nela `migrations/29991231000000_audit_spike/migration.sql` com o essencial da Task 2:
    - `CREATE SCHEMA audit`;
    - `audit.events` com `PARTITION BY RANGE (created_at)` e 1 partição mensal + `DEFAULT`;
    - `audit.chain_heads`;
    - uma função plpgsql qualquer;
    - um gatilho `BEFORE UPDATE`.
  - Criar o banco `tramita_audit_spike` e um shadow `tramita_audit_spike_shadow` no container `tramita-postgres_test-1`, via `docker exec ... psql -U tramita -d postgres -c 'CREATE DATABASE ...'`.

- [ ] **Step 2: `migrate deploy` no banco do experimento.**
  Run: `DATABASE_URL=postgresql://tramita:tramita@localhost:5433/tramita_audit_spike pnpm --filter api exec prisma migrate deploy --schema <scratch>/schema.prisma`
  Expected: `All migrations have been successfully applied`.

- [ ] **Step 3: `migrate diff` das migrations contra o schema Prisma.**
  Run: `pnpm --filter api exec prisma migrate diff --from-migrations <scratch>/migrations --to-schema-datamodel <scratch>/schema.prisma --shadow-database-url postgresql://tramita:tramita@localhost:5433/tramita_audit_spike_shadow --script`
  Expected: `-- This is an empty migration.`

- [ ] **Step 4: `migrate dev --create-only` não propõe apagar nada do `audit`.**
  Run: `DATABASE_URL=...tramita_audit_spike pnpm --filter api exec prisma migrate dev --create-only --name noop --schema <scratch>/schema.prisma`
  Expected: "Already in sync" / nenhuma migration criada, e nenhum `DROP` mencionando `audit`.

- [ ] **Step 5: Decidir e registrar.**
  - Steps 2–4 passaram → **caminho A** (schema `audit` invisível para o Prisma).
  - Algum falhou → **caminho B**:
    - `previewFeatures = ["multiSchema"]` e `schemas = ["public", "audit"]` no datasource;
    - modelo `AuditEvent` com `@@schema("audit")`;
    - partições, funções e gatilhos continuam no SQL;
    - repetir os Steps 2–4 com B.
  - Ledger: `Task 1: Ruling: caminho <A|B> — <saída dos steps> — <custo se errado>`.
  - Apagar os dois bancos do experimento e a pasta scratch.

### Task 2: Migration — base da trilha e ajustes no `public`

**Files:**
- Modify: `apps/api/prisma/schema.prisma`:
  - `TaskHistory.reason String?`;
  - `Task.column` com `onDelete: Restrict`;
  - `NotificationLog` com `@@index([taskId])`.
- Create: `apps/api/prisma/migrations/<ts>_audit_trail_base/migration.sql`. Gerar com `pnpm --filter api migrate:dev --name audit_trail_base --create-only` e acrescentar o SQL do `audit`.
- Test: `apps/api/src/modules/audit/audit-db.test.ts`

**Interfaces:**
- Produces (SQL):
  - `audit.append(p_chain_key text, p_organization_id text, p_actor_type text, p_actor_id text, p_actor_name text, p_actor_role text, p_ip text, p_user_agent text, p_action text, p_entity_type text, p_entity_id text, p_client_id text, p_summary text, p_reason text, p_changes jsonb, p_snapshot jsonb) RETURNS bigint` (o `seq`);
  - `audit.event_digest(prev bytea, e audit.events) RETURNS bytea`;
  - `audit.verify_chain(p_chain_key text) RETURNS TABLE(ok boolean, broken_seq bigint)`, que aponta o primeiro `seq` com hash errado ou buraco, ou devolve `(true, null)`;
  - `audit.ensure_partitions(p_months_ahead int) RETURNS int` (quantas criou).
- Tabelas:
  - `audit.events`: colunas da spec mais `chain_key text NOT NULL`; PK `(created_at, id)`; índice único `(chain_key, seq, created_at)`; índices `(organization_id, created_at)`, `(organization_id, client_id, created_at)`, `(organization_id, actor_id, created_at)`, `(organization_id, action, created_at)`.
  - `audit.chain_heads(chain_key text PK, seq bigint NOT NULL, hash bytea NOT NULL)`.

**Algoritmo de `audit.append`** (o teste não determina a ordem):
1. `SET LOCAL lock_timeout = '5s'`.
2. `INSERT INTO audit.chain_heads (chain_key, seq, hash) VALUES (p_chain_key, 0, '\x') ON CONFLICT DO NOTHING`.
3. `SELECT seq, hash ... FOR UPDATE`: o lock da corrente é a linha da ponta, e não um advisory lock.
4. Monta a linha com `seq + 1`, `created_at = clock_timestamp()` e `hash = event_digest(prev_hash, linha)`.
5. Faz o insert e atualiza `chain_heads`.

A imutabilidade de `audit.events` vem de gatilhos `BEFORE UPDATE OR DELETE` (por linha) e `BEFORE TRUNCATE` (por
statement), que dão `RAISE EXCEPTION 'audit.events is append-only'`.

- [ ] **Step 1: Escrever os testes que falham** em `audit-db.test.ts`, chamando as funções com `prisma.$queryRaw`.
  Cada teste usa um `chain_key` único, `test-<cuid>`.
  - `append numbers a chain 1, 2, 3 and links each hash to the previous one`: o `seq` volta 1, 2, 3; `verify_chain` dá `(true, null)`.
  - `two chains do not share seq`: chaves A e B começam ambas em 1.
  - `20 concurrent appends on the same chain get seq 1..20 with no gap`: `Promise.all` de 20 `$transaction`. Os `seq` ordenados são exatamente 1..20.
  - `UPDATE, DELETE and TRUNCATE on audit.events are refused`: cada um rejeita com `/append-only/`.
  - `a row changed behind the trigger breaks the chain at its seq`: `ALTER TABLE audit.events DISABLE TRIGGER USER` (o teste roda como dono), `UPDATE` do `summary` do `seq` 2, reabilita, e `verify_chain` dá `(false, 2)`.
  - `the same row always produces the same hash`: recalcular `event_digest` de uma linha gravada é igual ao `hash` dela.
  - `partitions exist for this month and the next 3, plus default`: `pg_inherits` de `audit.events` contém os nomes `events_YYYY_MM` esperados e `events_default`.
  - `ensure_partitions is idempotent`: chamar duas vezes, e a segunda devolve 0.
  - `a column that still has tasks cannot be deleted`: `prisma.column.delete` numa coluna com tarefa rejeita (FK `Restrict`).
- [ ] **Step 2: Rodar e ver falhar.**
  Run: `cd apps/api && npx vitest run src/modules/audit/audit-db.test.ts`
  Expected: FAIL, `schema "audit" does not exist` / `function audit.append does not exist`.
- [ ] **Step 3: Escrever a migration** com o schema Prisma alterado + o SQL do `audit` (caminho da Task 1).
  Aplicar no dev (`pnpm --filter api migrate:dev`) e no banco de teste:
  `DATABASE_URL=postgresql://tramita:tramita@localhost:5433/tramita_test pnpm --filter api migrate:deploy`.
- [ ] **Step 4: Rodar e ver passar.** O mesmo comando do Step 2. Expected: PASS.
- [ ] **Step 5: Sem divergência.**
  Run: `prisma migrate diff --from-migrations prisma/migrations --to-schema-datamodel prisma/schema.prisma --shadow-database-url <shadow temporário> --script`.
  Expected: `-- This is an empty migration.`
- [ ] **Step 6: Commit.** Mensagem: `feat(audit): trilha imutável com corrente por escritório no schema audit`.

### Task 3: `recordAudit` no app

**Files:**
- Create: `apps/api/src/modules/audit/audit.types.ts`, `audit.service.ts`, `audit-context.ts`
- Modify: `apps/api/src/modules/tasks/tasks.service.ts:22-25` (Actor)
- Test: `apps/api/src/modules/audit/audit.service.test.ts`

**Interfaces:**
- Produces:
  - `type AuditAction = 'task.deleted' | 'task.regenerated' | 'task.disregarded' | 'task.reconsidered'`;
  - `interface AuditEvent { organizationId: string | null; action: AuditAction; entityType: 'task'; entityId: string; clientId: string | null; summary: string; reason?: string; changes?: Record<string, [unknown, unknown]>; snapshot?: Record<string, unknown> }`;
  - `interface AuditActor { type: 'user' | 'client_user' | 'master' | 'system'; id: string | null; name: string | null; role: string | null; ip: string | null; userAgent: string | null }`;
  - `recordAudit(db: Prisma.TransactionClient | typeof prisma, actor: AuditActor, event: AuditEvent): Promise<bigint>` — monta `chain_key = event.organizationId ?? '_system'` e chama `audit.append` via `$executeRaw`/`$queryRaw`;
  - `auditActorFrom(request: FastifyRequest): AuditActor` — pega papel, ip e user-agent do request; o nome é resolvido por `resolveActorName` dentro do service;
  - `Actor` ganha os campos opcionais `role?: string`, `ip?: string | null`, `userAgent?: string | null`;
  - `toAuditActor(actor: Actor, name: string): AuditActor`.

- [ ] **Step 1: Testes que falham.**
  - `an event recorded inside a transaction that commits is in audit.events with actor, org and client`.
  - `an event recorded inside a transaction that rolls back leaves nothing`: `$transaction(async tx => { await recordAudit(tx, ...); throw new Error('x') })`, e depois a contagem por `entity_id` dá 0.
  - `works inside an array transaction too`: `prisma.$transaction([prisma.task.update(...), recordAuditStatement(...)])`, se o caminho A exigir a forma `$executeRaw` em array. A forma escolhida fica no ledger.
  - `an event without organization goes to the _system chain`.
  - `snapshot and changes are stored as jsonb and the reason as text`.
- [ ] **Step 2: Rodar e ver falhar.** Run: `npx vitest run src/modules/audit/audit.service.test.ts`. Expected: FAIL, módulo inexistente.
- [ ] **Step 3: Implementar** os três arquivos e os campos novos do `Actor`.
  - Nas rotas de `/tasks`, preencher `role`, `ip` e `userAgent` com `request.user.role`, `request.ip` e `request.headers['user-agent'] ?? null`, num helper `actorFrom(request)` em `tasks.routes.ts`.
- [ ] **Step 4: Rodar e ver passar.** Expected: PASS.
- [ ] **Step 5: Commit.** Mensagem: `feat(audit): recordAudit grava na mesma transação da ação`.

### Task 4: Cron de partições

**Files:**
- Create: `apps/api/src/workers/audit-partitions.cron.ts`
- Modify: `apps/api/src/worker.ts` (registrar na lista de workers e de crons do log `worker started`)
- Test: `apps/api/src/workers/audit-partitions.cron.test.ts`

**Interfaces:**
- Produces:
  - `ensureAuditPartitions(): Promise<number>`, que chama `SELECT audit.ensure_partitions(3)`;
  - `startAuditPartitionsCronWorker()`, no padrão de `inbox-purge.cron.ts`: `repeat: { pattern: '0 4 1 * *', tz: 'America/Sao_Paulo' }`, `...JOB_RETENTION`, `jobId: 'audit-partitions'`, `observeWorker`.

- [ ] **Step 1: Teste que falha:** `ensureAuditPartitions creates nothing when the next 3 months exist and logs how many it created`.
- [ ] **Step 2: Rodar e ver falhar.** Expected: FAIL, módulo inexistente.
- [ ] **Step 3: Implementar** e registrar no `worker.ts`.
  - O worker também chama `ensureAuditPartitions()` uma vez ao subir, antes de `recordWorkerHeartbeat`.
  - Um erro aqui é logado (`audit partitions not ensured`) e não derruba o worker.
- [ ] **Step 4: Rodar e ver passar.** Expected: PASS.
- [ ] **Step 5: Commit.** Mensagem: `feat(audit): partições da trilha criadas todo mês pelo worker`.

### Task 5: Tarefa virgem e exclusão

**Files:**
- Create: `apps/api/src/modules/tasks/task-pristine.ts`
- Modify:
  - `apps/api/src/modules/tasks/tasks.service.ts:562-577` (`deleteTask`);
  - `tasks.routes.ts` (rota DELETE passa `actor`; nova rota `GET /tasks/:id/actions`);
  - `src/api-docs/work.ts`, `docs/SPEC.md`.
- Test: `apps/api/src/modules/tasks/task-pristine.test.ts`, `apps/api/src/modules/tasks/task-delete.test.ts`

**Interfaces:**
- Produces:
  - `isTaskPristine(tx: Prisma.TransactionClient, taskId: string): Promise<boolean>`;
  - `lockTask(tx: Prisma.TransactionClient, taskId: string): Promise<void>`, que faz `SELECT 1 FROM tasks WHERE id = $1 FOR UPDATE`;
  - `deleteTask(id: string, organizationId: string, actor: Actor): Promise<{ ok: true }>`;
  - `getTaskActions(id: string, organizationId: string, actor: Actor): Promise<{ canDelete: boolean; canReconsider: boolean }>`.

**Regra de "virgem"** (spec Parte 1 + decisão desta entrega): a tarefa NÃO é virgem se tiver qualquer um destes:
- `TaskHistory` com `actorType` em `('user','client')` e `action <> 'created'`;
- `Comment` (inclusive removido);
- `Attachment` (inclusive removido);
- `TaskDeliverable` com `deliveredAt` preenchido;
- `TaskApproval`;
- `Protocol`;
- `TaskDocumentRequirement` com `status <> 'PENDING'` ou `attachmentId` preenchido;
- `ReceivedDocument` com o `taskId`;
- `NotificationLog` com o `taskId` e `status = 'SENT'`.

Não contam:
- histórico com `actorType = 'system'`;
- `TaskPause`;
- `TaskDependency`;
- entregas e pedidos de documento configurados e ainda não usados.

Desvio da spec, que lista dependência como "história":
- as dependências nascem do modelo de processo na criação da OS, então contá-las tornaria toda OS de processo
  não virgem;
- a pausa não tem autor, e a pausa feita por pessoa já deixa histórico de `user`.

Ledger: `Task 5: Ruling: TaskDependency e TaskPause não contam — nascem da estrutura ou do sistema; a ação humana
já aparece no histórico — custo: nenhuma ação de pessoa fica de fora`.

- [ ] **Step 1: Testes que falham.**
  - Em `task-pristine.test.ts`, `it.each` com uma linha por condição: cada uma, sozinha, torna a tarefa não virgem.
  - Também em `task-pristine.test.ts`:
    - `a recurring task born BLOCKED by the system is pristine`;
    - `an OS paused automatically is pristine`;
    - `a task with only a configured, unanswered document request is pristine`;
    - `a task in a process with dependencies is pristine`.
  - Em `task-delete.test.ts`:
    - `deleting a pristine task removes it and records task.deleted with a snapshot (title, clientId, boardId, columnTitle, dueDate, assigneeId, competence, recurringTemplateId) and the actor`;
    - `deleting a task with history → 409 "Essa tarefa já tem histórico e não pode ser excluída. Use Desconsiderar." and nothing recorded`;
    - `a comment added after the check cannot be deleted with the task`: dentro da transação de `deleteTask`, com a tarefa travada, um `prisma.comment.create` concorrente espera e, depois do commit, falha por FK ou a exclusão não acontece. Assertir que comentário e tarefa nunca somem juntos;
    - `GET /tasks/:id/actions → canDelete true for a pristine task and false after a comment; canReconsider true only for ORG_ADMIN on a DISREGARDED task`;
    - `ORG_MEMBER → 403 on DELETE` (papel de hoje).
- [ ] **Step 2: Rodar e ver falhar.**
  Run: `npx vitest run src/modules/tasks/task-pristine.test.ts src/modules/tasks/task-delete.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implementar.**
  - `deleteTask` passa a ser uma `$transaction(async tx)`, nesta ordem: `lockTask` → `isTaskPristine` (senão 409) → snapshot → `tx.task.delete` → `recordAudit` (última instrução).
  - Mantém, depois da transação, a liberação dos dependentes e o `syncProcessCompletion`.
  - Remove a checagem antiga de protocolo: está coberta por "virgem".
- [ ] **Step 4: Rodar e ver passar.**
- [ ] **Step 5: Docs da rota.**
  - `work.ts`: `'DELETE /tasks/:id'` com a descrição "Só tarefa sem histórico; com histórico → Desconsiderar"; nova entrada `'GET /tasks/:id/actions'`.
  - SPEC; `pnpm --filter api audit:routes && pnpm --filter api docs:api`.
  - Rodar `npx vitest run src/plugins/openapi.test.ts`. Expected: PASS.
- [ ] **Step 6: Commit.** Mensagem: `feat(tasks): só tarefa sem histórico pode ser excluída, e a exclusão fica na trilha`.

### Task 6: Regenerar com a mesma regra

**Files:**
- Modify:
  - `apps/api/src/modules/recurring-templates/recurring-templates.service.ts:762-830` (`regenerateTask`);
  - `tasks.routes.ts:94` (passa o `actor`);
  - `apps/api/src/modules/requests/requests.service.ts:215-262` (só troca as contagens por `isTaskPristine`; o motivo entra na Task 7).
- Test: `apps/api/src/modules/recurring-templates/regenerate.test.ts` (criar ou estender o existente: `grep -rl regenerateTask src --include=*.test.ts`)

**Interfaces:**
- Consumes: `isTaskPristine`, `lockTask`, `recordAudit`, `toAuditActor`.
- Produces: `regenerateTask(taskId: string, organizationId: string, actor: Actor)`.

- [ ] **Step 1: Testes que falham.**
  - `regenerating a pristine recurring task that the system created BLOCKED now works (was refused before)`;
  - `regenerating records task.regenerated with a snapshot of the old task and the new task id in changes`;
  - `regenerating a task with a comment → 409 (message unchanged)`.
- [ ] **Step 2: Rodar e ver falhar.**
- [ ] **Step 3: Implementar.**
  - A exclusão e a liberação do log de geração passam para uma `$transaction(async tx)`: `lockTask` → `isTaskPristine` → `recurringGenerationLog.deleteMany` → `task.delete` → `recordAudit`.
  - Depois, `generateTaskForAssignment` como hoje. O `changes` do evento leva `{ taskId: [old, new] }`; ele é gravado depois da geração, numa transação curta própria com `recordAudit`.
  - Ledger: `Ruling: task.regenerated é gravado depois da geração, em transação própria — a geração não aceita tx externa — custo: uma falha entre os dois deixa a tarefa nova sem o evento; logado como 'regenerate audit not recorded'`.
- [ ] **Step 4: Rodar e ver passar.**
- [ ] **Step 5: Catálogo.** `'POST /tasks/:id/regenerate'` com a descrição atualizada; `audit:routes && docs:api`.
- [ ] **Step 6: Commit.** Mensagem: `feat(recurring): regenerar segue a regra de tarefa virgem e fica na trilha`.

### Task 7: Desconsiderar com motivo

**Files:**
- Modify:
  - `apps/api/src/modules/tasks/tasks.schema.ts:21-40` (`reason` em `updateTaskSchema` e `moveTaskSchema`);
  - `tasks.service.ts` (`updateTask` ~400, `moveTask` ~155);
  - `requests.service.ts:215-262`;
  - `work.ts`, `docs/SPEC.md`.
- Test: `apps/api/src/modules/tasks/task-disregard.test.ts`

**Interfaces:**
- Produces:
  - `const reasonField = z.string().trim().min(5, 'Informe o motivo para desconsiderar a tarefa').max(500)`; o schema exporta `reason: reasonField.optional()`;
  - `assertDisregardReason(reason: string | undefined): string`, que lança o 422 com a mensagem exata quando falta;
  - `TaskHistory.reason` preenchido nas entradas `status_changed` de/para `DISREGARDED`.

- [ ] **Step 1: Testes que falham.**
  - `PATCH status DISREGARDED without reason → 422 "Informe o motivo para desconsiderar a tarefa", task unchanged, no history, no audit`;
  - `PATCH status DISREGARDED with reason "     " → 422 (trim)`;
  - `PATCH status DISREGARDED with reason → status changed, history status_changed has the reason, audit task.disregarded with reason and changes {status: [OPEN, DISREGARDED]}`;
  - `moving to a column with statusEffect DISREGARDED without reason → 422; with reason → moved, history and audit with the reason`;
  - `ORG_MEMBER in scope can disregard (same rule as today)`;
  - `cancelling an approved request disregards its task with the request reason in history and audit`.
- [ ] **Step 2: Rodar e ver falhar.** Run: `npx vitest run src/modules/tasks/task-disregard.test.ts`.
- [ ] **Step 3: Implementar.**
  - Em `updateTask` e `moveTask`, quando o status calculado é `DISREGARDED` e o atual não é: valida o motivo antes de tudo, grava `reason` no `status_changed`, e `recordAudit` como última instrução da transação que já existe.
  - Em `updateTask`, se a gravação hoje não for uma transação interativa, passa a ser, só para esse caso.
  - Em `cancelApprovedRequest`: o motivo é o `reason` da solicitação; se vier vazio, `"Solicitação cancelada"`.
- [ ] **Step 4: Rodar e ver passar.** Rodar também `npx vitest run src/modules/tasks src/modules/requests src/modules/os`, onde há testes que desconsideram via PATCH sem motivo. Ajustar esses testes para mandar motivo (exemplo: `os-deadline.test.ts:120`). Mudança de teste só onde o comportamento novo exige.
- [ ] **Step 5: Catálogo:** `reason` aparece no body de `PATCH /tasks/:id` e `PATCH /tasks/:id/move` pelo schema; descrição curta. SPEC; `audit:routes && docs:api`.
- [ ] **Step 6: Commit.** Mensagem: `feat(tasks): desconsiderar exige motivo e fica no histórico e na trilha`.

### Task 8: Reconsiderar só admin

**Files:**
- Create: `apps/api/src/modules/tasks/task-reconsider.ts`
- Modify:
  - `tasks.service.ts` (`updateTask`, `moveTask`);
  - `tasks.routes.ts` (nova rota `POST /tasks/:id/reconsider`);
  - `tasks.schema.ts` (`reconsiderTaskSchema = z.object({ reason: reasonField com mensagem de reconsiderar })`);
  - `work.ts` (com `roles: ['ORG_ADMIN']` nas três entradas afetadas), `docs/SPEC.md`.
- Test: `apps/api/src/modules/tasks/task-reconsider.test.ts`

**Interfaces:**
- Produces:
  - `assertCanReconsider(actor: Actor, reason: string | undefined): string`: primeiro o 403 se `actor.role !== 'ORG_ADMIN'`, depois o 422;
  - `reconsiderTask(id: string, organizationId: string, reason: string, actor: Actor)`: volta ao status e à coluna de antes, lidos do último `status_changed` (`toValue = 'DISREGARDED'`, então `fromValue`) e do último `moved_to` anterior. A Review Focus 5 define o fallback de coluna;
  - `POST /tasks/:id/reconsider` → 200 com a tarefa.

- [ ] **Step 1: Testes que falham.**
  - `ORG_MANAGER PATCH status OPEN on a DISREGARDED task → 403 "Só o administrador pode reconsiderar uma tarefa desconsiderada"`;
  - `ORG_MEMBER moving a DISREGARDED task to another column → 403`;
  - `ORG_ADMIN without reason → 422 "Informe o motivo para reconsiderar a tarefa"`;
  - `ORG_ADMIN with reason via PATCH → status changed, history with the reason, audit task.reconsidered`;
  - `POST /tasks/:id/reconsider puts the task back in the status and column it had before`;
  - `POST /tasks/:id/reconsider when that column no longer exists → first OPEN column, else the first column`;
  - `reordering a DISREGARDED task inside its own column needs no reason and works for ORG_MEMBER`;
  - `no service other than updateTask, moveTask and reconsiderTask moves a task out of DISREGARDED`. Varre `src/**/*.ts` (sem `*.test.ts`) à procura de escritas `status:` em `task.update`/`updateMany` e confere uma lista permitida. Os achados de hoje entram na lista com um comentário do porquê não tiram de `DISREGARDED`: aprovações e prazos de OS filtram `notIn: ['DONE','DISREGARDED']`. Conferir cada um ao montar a lista.
  - `the client is not notified when a task is reconsidered`: nenhum `enqueueNotification` com o `taskId`.
- [ ] **Step 2: Rodar e ver falhar.**
- [ ] **Step 3: Implementar.** `updateTask` e `moveTask` chamam `assertCanReconsider` quando o status atual é `DISREGARDED` e o novo não é. Mesma gravação de histórico e trilha da Task 7, com `task.reconsidered`.
- [ ] **Step 4: Rodar e ver passar.**
- [ ] **Step 5: Catálogo, SPEC,** `audit:routes && docs:api`, e `npx vitest run src/plugins/openapi.test.ts src/api-docs`.
- [ ] **Step 6: Commit.** Mensagem: `feat(tasks): só o admin reconsidera tarefa desconsiderada, com motivo`.

### Task 9: Rollback da OS só cobre a transação

**Files:**
- Modify: `apps/api/src/modules/os/os.service.ts:213-220` e `createProcessOS`
- Test: `apps/api/src/modules/os/os.service.test.ts` (estender)

- [ ] **Step 1: Teste que falha:** `an AppError raised after the OS were committed (afterOSCreated) keeps the board and its tasks`. Usar `vi.spyOn` no módulo que `afterOSCreated` chama, para lançar `AppError`. Hoje o rollback tenta apagar o quadro e falha com FK `Restrict`.
- [ ] **Step 2: Rodar e ver falhar.**
- [ ] **Step 3: Implementar.** `createProcessOS` devolve depois do commit e o `catch` do rollback envolve só a chamada da transação. `afterOSCreated` roda fora do `catch`.
- [ ] **Step 4: Rodar e ver passar**, junto com `npx vitest run src/modules/os`.
- [ ] **Step 5: Commit.** Mensagem: `fix(os): desfazer a criação de processo nunca tenta apagar OS já gravadas`.

### Task 10: Telas

**Files:**
- Modify:
  - `apps/web/src/types/index.ts:156` (`TaskHistory.reason: string | null`; novo `TaskActions`);
  - `apps/web/src/components/shared/TaskDrawer.tsx`;
  - `apps/web/src/hooks/useBoard.ts`;
  - `apps/web/src/pages/app/Board.tsx:49`;
  - `apps/web/src/pages/app/Tasks.tsx:233`.
- Create: `apps/web/src/components/shared/task-proof/disregardReason.ts`
- Test: `apps/web/src/components/shared/task-proof/disregardReason.test.ts`, `TaskDrawer` (estender), `hooks/useBoard.test.tsx` (estender), `apps/web/e2e/flows/task-proof.spec.ts`

**Interfaces:**
- Produces:
  - `askDisregardReason(): Promise<string | null>` e `askReconsiderReason(): Promise<string | null>`, com `askText` de `@/components/ui/app-dialogs`:
    - título "Desconsiderar tarefa" / "Reconsiderar tarefa";
    - rótulo "Motivo";
    - placeholder "Ex.: tarefa gerada em duplicidade";
    - validação de 5 a 500 caracteres antes de enviar.
  - `withReasonOnStatus<T>(status, call: (extra: { reason?: string }) => Promise<T>): Promise<T | null>`: pede o motivo quando o status é `DISREGARDED`; devolve `null` se a pessoa cancelar.

- [ ] **Step 1: Testes unitários que falham.**
  - `choosing Desconsiderado in the drawer asks the reason and sends it`;
  - `cancelling the reason keeps the status`;
  - `dropping a card on a DISREGARDED column asks the reason; cancelling puts the card back`;
  - `a DISREGARDED card cannot be dragged by a non-admin and shows "Só o administrador reconsidera"`;
  - `the admin sees "Reconsiderar" in the drawer of a DISREGARDED task and it sends the reason`;
  - `"Excluir tarefa" appears only when GET /tasks/:id/actions says canDelete`;
  - `history shows "motivo: …" for entries with reason`.
- [ ] **Step 2: Rodar e ver falhar.** Run: `pnpm --filter web test -- disregardReason TaskDrawer useBoard`.
- [ ] **Step 3: Implementar.**
  - `useBoard.moveMutation` combina `withDelayReason` e `withReasonOnStatus` pelo `statusEffect` da coluna de destino.
  - Arrastar fica desligado (`disabled` no `useSortable`/`useDraggable`) para tarefa `DISREGARDED` quando `useAuth().user?.role !== 'ORG_ADMIN'`.
  - O drawer consulta `['task-actions', task.id]`.
  - A confirmação de "Excluir tarefa" diz: "A tarefa ainda não tem histórico e será excluída. Isso fica registrado."
- [ ] **Step 4: Rodar e ver passar.**
- [ ] **Step 5: E2E `task-proof.spec.ts`.**
  - Colaborador: desconsidera com motivo e vê o cadeado.
  - Admin: reconsidera com motivo; o histórico mostra os dois motivos; uma tarefa nova sem histórico é excluída pelo drawer.
  - Run: `pnpm --filter web test:e2e` (sozinho, portas 3901/5901). Expected: tudo verde.
- [ ] **Step 6: Screenshots reais.** Servidores novos, mortos pelo PID no fim. Cobrir:
  - modal de motivo;
  - cartão com cadeado;
  - botão Reconsiderar;
  - histórico com motivo;
  - claro e escuro.
- [ ] **Step 7: Commit.** Mensagem: `feat(web): motivo ao desconsiderar, reconsiderar só admin, excluir só tarefa sem histórico`.

### Task 11: Fechamento

- [ ] **Step 1:** Suíte completa da API, sozinha: `pnpm --filter api test > <scratch>/api.log`. Expected: tudo passa.
- [ ] **Step 2:** `pnpm --filter web test`, `pnpm --filter api exec tsc --noEmit`, `pnpm --filter web exec tsc --noEmit`. Expected: limpos.
- [ ] **Step 3:** `docker build -f apps/api/Dockerfile .` e `docker build -f apps/web/Dockerfile .` (com `VITE_API_URL`). Expected: ok.
- [ ] **Step 4:** Num container da imagem nova contra um banco limpo, conferir que `migrate deploy` aplica `audit_trail_base` rodando como `node`, e que o worker loga as partições.
- [ ] **Step 5:** `docs/tech-debt.md`: tirar o item "Excluir tarefa apaga o histórico"; registrar o que fica para a Entrega 2 (usuário de banco, âncora, cifragem e o resto do catálogo).
- [ ] **Step 6:** Commit: `docs(audit): entrega 1 fechada`. Depois: `db-migration-checker` na migration, `security-auditor` (permissões de reconsiderar e de excluir) e `code-reviewer` da branch inteira até `REVIEW_RESULT: APPROVED`.
