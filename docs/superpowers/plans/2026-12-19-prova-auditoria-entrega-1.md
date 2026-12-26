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

O app grava com `recordAudit(tx, actor, event)`, sempre como última instrução de uma transação interativa da ação.
As regras da tarefa ficam em `tasks.service.ts`. A definição de tarefa "virgem" fica numa função única,
`isTaskPristine`.

**Tech Stack:** Fastify 5, Prisma 6.19, PostgreSQL 16 (plpgsql, `sha256()`), BullMQ, Vitest, React 19 + TanStack
Query + dnd-kit, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-19-prova-e-auditoria-design.md` (Partes 1 e 2, Entrega 1).

## Global Constraints

**Banco e migration**
- Produção com clientes. O Prisma aplica cada `migration.sql` numa transação só, então o `public` muda em **duas migrations**:
  - `audit_trail_base`:
    - `SET LOCAL lock_timeout = '10s'` na primeira linha;
    - adiciona coluna opcional e índice;
    - troca a FK `tasks.columnId` de `CASCADE` para `RESTRICT` com `NOT VALID` (só o catálogo, lock curto).
  - `task_column_fk_validate`: só `ALTER TABLE tasks VALIDATE CONSTRAINT ...`. Isso pega `SHARE UPDATE EXCLUSIVE` e não bloqueia escrita.
  - `audit_schema` (terceira migration): o schema `audit` inteiro.

  Antes do merge, o Max confere quantas linhas tem `tasks` em produção (comando de container na entrega). Se o deploy cair por `lock_timeout`, subir de novo não basta: o Prisma guarda a migration como falha (P3009) e recusa as próximas até `prisma migrate resolve` (passo a passo em `docs/OPERACAO.md`).

  O schema `audit` é novo. Todo objeto dele é criado de forma reexecutável: `CREATE SCHEMA IF NOT EXISTS`, `CREATE TABLE IF NOT EXISTS`, `CREATE OR REPLACE FUNCTION`, `DROP TRIGGER IF EXISTS` + `CREATE TRIGGER`. Motivo: `migrate:reset` derruba só o `public`.
- As migrations rodam sozinhas no entrypoint (`prisma migrate deploy`).

**Motivo e mensagens**
- Motivo (`reason`): `z.string().trim().min(5).max(500)`.
- Mensagens exatas:
  - 409 `Essa tarefa já tem histórico e não pode ser excluída. Use Desconsiderar.`
  - 422 `Informe o motivo para desconsiderar a tarefa`
  - 422 `Informe o motivo para reconsiderar a tarefa`
  - 403 `Só o administrador pode reconsiderar uma tarefa desconsiderada`
  - 503 `Muitas alterações ao mesmo tempo neste escritório. Tente de novo.` (quando o lock da corrente estoura)

**Ordem das checagens**
- Ao entrar em `DISREGARDED`: o 422 do motivo vem antes de qualquer outra validação de status.
- Numa tarefa `DISREGARDED`: **qualquer troca de coluna ou de status** exige `ORG_ADMIN` (403). O motivo (422) é exigido quando o status sai de `DISREGARDED`. Reordenar na mesma coluna não exige nada.
- O status atual é relido **dentro** da transação, depois de `lockTask`.

**Trilha**
- Ações nesta entrega: `task.deleted`, `task.regenerated`, `task.regenerated_linked`, `task.disregarded`, `task.reconsidered`.
- `task.due_date_changed`, `task.assignee_changed` e `task.department_changed` ficam para a Entrega 2, com o resto do catálogo.
- `recordAudit` só existe para transação interativa (`prisma.$transaction(async (tx) => ...)`).
  - Toda transação que grava na trilha usa `{ timeout: 15_000 }`.
  - O SQL de `append` usa `SET LOCAL lock_timeout = '5s'`.
  - O erro `55P03` vira o 503 acima.
- Corrente sem escritório: `chain_key = '_system'`. Correntes de escritório: `chain_key = organizationId`.
- Hash, calculado no banco por `audit.event_digest`:
  - fórmula: `sha256(prev_hash || convert_to(jsonb_build_array(id, chain_key, organization_id, seq, <created_at>, actor_type, actor_id, actor_name, actor_role, ip, user_agent, action, entity_type, entity_id, client_id, summary, reason, changes, snapshot)::text, 'UTF8'))`;
  - `<created_at>` = `to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
  - `prev_hash` e `hash` **não** entram no array;
  - o `prev_hash` do primeiro registro é `'\x'::bytea`.
- Partições: do mês atual até 3 meses à frente, mais `audit.events_default`. Cada partição, inclusive a default, recebe o próprio gatilho `BEFORE TRUNCATE`. O cron mensal chama `audit.ensure_partitions(3)`.
- Os testes da API não limpam `audit.events` (imutável). Eles filtram pelo `organization_id` criado no teste.

**Regras do CLAUDE.md e da execução**
- Zod nas entradas; `AppError`; sem `any` e sem `as unknown`; pino, nunca `console.log`.
- Rota mudou → no mesmo commit:
  - catálogo `src/api-docs/work.ts`, com `roles` quando o papel é checado no service;
  - `pnpm --filter api audit:routes && pnpm --filter api docs:api`;
  - `docs/SPEC.md`.
- Nunca rodar um arquivo de teste da API enquanto a suíte completa roda (banco compartilhado). E2E e suíte da API nunca em paralelo.
- Decisões que o Max confirma antes da execução:
  - `TaskDependency` e `TaskPause` não contam para "virgem";
  - uma tarefa ligada a uma solicitação (`Task.sourceRequestId` / `Request.taskId`) **conta**: não é virgem;
  - um aviso já **enviado** ao cliente (`NotificationLog` `SENT`) conta. Uma tarefa que avisou o cliente na criação já não pode ser excluída nem regenerada, só desconsiderada. Hoje regenerar não olha os avisos, então isso **restringe** o regenerar atual;
  - o cancelamento de solicitação aprovada **mantém** a regra de hoje: recusa se houver qualquer pedido de documento ou entrega configurado. Isso é além de "virgem", para não afrouxar o que já existe.

## Review Focus

1. **Reordenar na mesma coluna:** reordenar uma tarefa desconsiderada dentro da própria coluna não exige motivo nem dá 403 ao colaborador. Teste na Task 8.
2. **Motivo só com espaços:** `"     "` dá 422 depois do `trim`, sem histórico nem trilha. Teste na Task 7.
3. **Transação desfeita:** se a ação falha depois do `recordAudit`, não sobra evento sem ação nem ação sem evento. Teste na Task 3.
4. **Coluna anterior apagada:** ao reconsiderar, se a coluna de antes da desconsideração foi apagada, a tarefa vai para a primeira coluna com efeito `OPEN`; se não houver, para a primeira do quadro. Teste na Task 8.
5. **Regenerar e a geração falha** (`FAILED`/`ALREADY_EXISTS` depois da exclusão): a tarefa antiga sumiu, mas o `task.regenerated` com a cópia existe. Teste na Task 6.

---

### Task 1: Portão — o Prisma convive com o schema `audit`?

Experimento descartável. Só a decisão vai para o ledger.

**Files:**
- Scratch: `/tmp/claude-1000/s/668958216551/scratchpad/audit-spike/` (cópia de `apps/api/prisma/` + uma migration nova)

- [ ] **Step 1: Montar o experimento.**
  - Copiar `apps/api/prisma/` para o scratch.
  - Criar `migrations/29991231000000_audit_spike/migration.sql` com:
    - `CREATE SCHEMA IF NOT EXISTS audit`;
    - `audit.events` com `PARTITION BY RANGE (created_at)`, 1 partição mensal + `DEFAULT`;
    - `audit.chain_heads`;
    - uma função plpgsql;
    - um gatilho `BEFORE UPDATE` no pai e um `BEFORE TRUNCATE` numa partição.
  - Criar os bancos `tramita_audit_spike` e `tramita_audit_spike_shadow` no container `tramita-postgres_test-1`: `docker exec tramita-postgres_test-1 psql -U tramita -d postgres -c 'CREATE DATABASE ...'`.
- [ ] **Step 2:** Run: `DATABASE_URL=postgresql://tramita:tramita@localhost:5433/tramita_audit_spike pnpm --filter api exec prisma migrate deploy --schema <scratch>/schema.prisma`. Expected: `All migrations have been successfully applied`.
- [ ] **Step 3:** Run: `pnpm --filter api exec prisma migrate diff --from-migrations <scratch>/migrations --to-schema-datamodel <scratch>/schema.prisma --shadow-database-url postgresql://tramita:tramita@localhost:5433/tramita_audit_spike_shadow --script`. Expected: `-- This is an empty migration.`
- [ ] **Step 4:** Run: `DATABASE_URL=...tramita_audit_spike pnpm --filter api exec prisma migrate dev --create-only --name noop --schema <scratch>/schema.prisma`. Expected: nenhuma migration criada e nenhum `DROP` do `audit`.
- [ ] **Step 5: Ver também se o `ALTER TABLE audit.events DISABLE TRIGGER USER` no pai propaga para as partições.** Isso decide como o teste de adulteração da Task 2b desliga o gatilho.
- [ ] **Step 6: Decidir.**
  - Steps 2–4 passaram → **caminho A**.
  - Algum falhou → **caminho B**:
    - `previewFeatures = ["multiSchema"]`, `schemas = ["public", "audit"]`;
    - modelo `AuditEvent` com `@@schema("audit")`, só para o Prisma conhecer a tabela;
    - partições, funções e gatilhos no SQL;
    - repetir os Steps 2–4.
  - Ledger: `Task 1: Ruling: caminho <A|B>; DISABLE TRIGGER no pai <propaga|não propaga> — <saídas> — <custo se errado>`.
  - Apagar os bancos e o scratch.

### Task 2a: Migration — ajustes no `public`

**Files:**
- Modify: `apps/api/prisma/schema.prisma`:
  - `TaskHistory.reason String?`;
  - `Task.column` com `onDelete: Restrict`;
  - `NotificationLog` com `@@index([taskId])`.
- Create: `apps/api/prisma/migrations/<ts>_audit_trail_base/migration.sql`. Gerar com `pnpm --filter api migrate:dev --name audit_trail_base --create-only`. Depois:
  - pôr `SET LOCAL lock_timeout = '10s';` na primeira linha;
  - trocar o `ADD CONSTRAINT` gerado por `ADD CONSTRAINT ... NOT VALID`.
- Create: `apps/api/prisma/migrations/<ts+1>_task_column_fk_validate/migration.sql` (só `VALIDATE CONSTRAINT`).
- Test: `apps/api/src/modules/audit/audit-db.test.ts` (o teste de coluna com tarefas)

- [ ] **Step 1: Teste que falha:** `a column that still has tasks cannot be deleted` (`prisma.column.delete` rejeita).
- [ ] **Step 2: Ver falhar.**
- [ ] **Step 3: Escrever as duas migrations e aplicar.**
  - Dev: `pnpm --filter api migrate:dev`.
  - Teste: `DATABASE_URL=postgresql://tramita:tramita@localhost:5433/tramita_test pnpm --filter api migrate:deploy`.
- [ ] **Step 4: Ver passar.** Depois, `migrate diff` contra um shadow temporário, criado e apagado no container. Expected: `-- This is an empty migration.`
- [ ] **Step 5: Ledger e commit.**
  - Ledger: `Ruling: índice em notification_logs.taskId sem CONCURRENTLY — a tabela ainda é pequena e o Prisma roda a migration numa transação — custo: alguns segundos de espera nos avisos durante o deploy`.
  - Commit: `feat(tasks): coluna com tarefas não pode ser apagada; motivo no histórico`.

### Task 2b: Migration — schema `audit`

**Files:**
- Create: `apps/api/prisma/migrations/<ts+2>_audit_schema/migration.sql`, gerada vazia com `pnpm --filter api migrate:dev --name audit_schema --create-only`, mais o SQL do `audit`. Não edite uma migration já aplicada: o checksum quebra.
- Test: `apps/api/src/modules/audit/audit-db.test.ts`

**Interfaces:**
- Produces (SQL):
  - `audit.append(p_chain_key text, p_organization_id text, p_actor_type text, p_actor_id text, p_actor_name text, p_actor_role text, p_ip text, p_user_agent text, p_action text, p_entity_type text, p_entity_id text, p_client_id text, p_summary text, p_reason text, p_changes jsonb, p_snapshot jsonb) RETURNS bigint`;
  - `audit.event_digest(p_prev bytea, e audit.events) RETURNS bytea`;
  - `audit.verify_chain(p_chain_key text) RETURNS TABLE(ok boolean, broken_seq bigint)`:
    - percorre por `seq`;
    - aponta o primeiro hash errado ou buraco;
    - no fim, compara o último `seq`/`hash` com `audit.chain_heads`;
    - se a ponta estiver à frente (registros do fim apagados), devolve `(false, <último seq encontrado + 1>)`;
  - `audit.ensure_partitions(p_months_ahead int) RETURNS int`:
    - cria as partições que faltam, cada uma com o gatilho `BEFORE TRUNCATE`, e devolve quantas criou;
    - se a `events_default` tiver linhas no intervalo de um mês a criar, não cria aquele mês e faz `RAISE WARNING 'audit partition % blocked by rows in events_default'`.
- Tabelas:
  - `audit.events`: colunas da spec mais `chain_key text NOT NULL`; PK `(created_at, id)`; único `(chain_key, seq, created_at)`; índices `(organization_id, created_at)`, `(organization_id, client_id, created_at)`, `(organization_id, actor_id, created_at)`, `(organization_id, action, created_at)`.
  - `audit.chain_heads(chain_key text PRIMARY KEY, seq bigint NOT NULL, hash bytea NOT NULL)`.

**Algoritmo de `audit.append`:**
1. `SET LOCAL lock_timeout = '5s'`.
2. `INSERT INTO audit.chain_heads VALUES (p_chain_key, 0, '\x') ON CONFLICT DO NOTHING`.
3. `SELECT seq, hash FROM audit.chain_heads WHERE chain_key = p_chain_key FOR UPDATE`. A linha da ponta é o lock da corrente.
4. Monta a linha: `id = gen_random_uuid()`, `seq + 1`, `created_at = clock_timestamp()`, `prev_hash` = hash da ponta, `hash = event_digest(prev_hash, linha)`.
5. Insere a linha e atualiza `chain_heads`.

**Imutabilidade:** no pai, gatilho de linha `BEFORE UPDATE OR DELETE`, que o Postgres clona para as partições. Em cada partição, gatilho de statement `BEFORE TRUNCATE`. Os dois fazem `RAISE EXCEPTION 'audit.events is append-only'`.

- [ ] **Step 1: Testes que falham.** Cada teste usa `chain_key` único `test-<cuid>`; as chamadas vão por `prisma.$queryRaw`.
  - `append numbers a chain 1, 2, 3 and verify_chain says ok`
  - `two chains do not share seq`
  - `20 concurrent appends on the same chain get seq 1..20 with no gap`
  - `UPDATE, DELETE and TRUNCATE are refused on the parent and directly on a monthly partition and on events_default`, com `/append-only/`
  - `a row changed behind the trigger breaks the chain at its seq`: desliga o gatilho como a Task 1 decidiu, faz `UPDATE` no `summary` do seq 2, religa, e espera `(false, 2)`.
  - `deleting the last rows behind the trigger is detected against chain_heads`
  - `recomputing event_digest of a stored row gives its hash`
  - `partitions exist for this month and the next 3, plus default, each with a TRUNCATE trigger`
  - `ensure_partitions is idempotent (second call returns 0)`
  - `running the audit part of the migration twice does not fail`: executa de novo o trecho do `audit` (lido do arquivo) num `$executeRawUnsafe`.
- [ ] **Step 2:** Run: `cd apps/api && npx vitest run src/modules/audit/audit-db.test.ts`. Expected: FAIL, `schema "audit" does not exist`.
- [ ] **Step 3: Escrever a migration e aplicar** (dev e banco de teste, como na Task 2a).
- [ ] **Step 4:** Rodar o Step 2 de novo. Expected: PASS.
- [ ] **Step 5:** `migrate diff` contra um shadow temporário. Expected: `-- This is an empty migration.`
- [ ] **Step 6: Commit.** Mensagem: `feat(audit): trilha imutável com corrente por escritório no schema audit`.

### Task 3: `recordAudit` no app

**Files:**
- Create: `apps/api/src/modules/audit/audit.types.ts`, `audit.service.ts`
- Modify:
  - `apps/api/src/modules/tasks/tasks.service.ts:22-25` (`Actor`);
  - `apps/api/src/modules/tasks/tasks.routes.ts` (helper `actorFrom`).
- Test: `apps/api/src/modules/audit/audit.service.test.ts`

**Interfaces:**
- Produces:
  - `type AuditAction = 'task.deleted' | 'task.regenerated' | 'task.regenerated_linked' | 'task.disregarded' | 'task.reconsidered'`;
  - `interface AuditEvent { organizationId: string | null; action: AuditAction; entityType: 'task'; entityId: string; clientId: string | null; summary: string; reason?: string; changes?: Record<string, [unknown, unknown]>; snapshot?: Record<string, unknown> }`;
  - `interface AuditActor { type: 'user' | 'client_user' | 'master' | 'system'; id: string | null; name: string | null; role: string | null; ip: string | null; userAgent: string | null }`;
  - `recordAudit(tx: Prisma.TransactionClient, actor: AuditActor, event: AuditEvent): Promise<bigint>`, que traduz o erro `55P03` em `AppError(503, ...)`. O `$queryRaw` entrega o erro do Postgres como `PrismaClientKnownRequestError` `P2010`, com o código em `meta.code`. O helper `isLockTimeout(err)` olha esse campo e também o `P2034`;
  - `toAuditActor(actor: Actor, name: string): AuditActor`;
  - `Actor` ganha os opcionais `role?: string; ip?: string | null; userAgent?: string | null`. Toda checagem de papel feita com `role` falha fechada: `undefined` conta como sem permissão;
  - `actorFrom(request: FastifyRequest): Actor` em `tasks.routes.ts`, usado em todas as rotas de `/tasks`.

- [ ] **Step 1: Testes que falham.**
  - `an event recorded in a committed transaction is stored with actor, org, client, reason, changes and snapshot`
  - `an event recorded in a transaction that throws afterwards leaves nothing`
  - `an event without organization goes to the _system chain`
  - `a lock timeout on the chain becomes 503 "Muitas alterações ao mesmo tempo neste escritório. Tente de novo."`: uma transação segura a ponta (`SELECT ... FOR UPDATE` em `chain_heads`) por 6 s, e a outra chama `recordAudit`.
- [ ] **Step 2:** Run: `npx vitest run src/modules/audit/audit.service.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Ver passar.**
- [ ] **Step 5: Commit.** Mensagem: `feat(audit): recordAudit grava na mesma transação da ação`.

### Task 4: Cron de partições

**Files:**
- Create: `apps/api/src/workers/audit-partitions.cron.ts`
- Modify: `apps/api/src/worker.ts` (lista `workers` e a lista `crons` do log `worker started`: `'audit-partitions'`)
- Test: `apps/api/src/workers/audit-partitions.cron.test.ts`

**Interfaces:**
- Produces:
  - `ensureAuditPartitions(): Promise<number>`;
  - `startAuditPartitionsCronWorker()`, no padrão de `inbox-purge.cron.ts`:
    - `repeat: { pattern: '0 4 1 * *', tz: 'America/Sao_Paulo' }`;
    - `...JOB_RETENTION`;
    - `jobId: 'audit-partitions'`;
    - `observeWorker(..., 'audit-partitions-cron')`;
    - log `logger.info({ created }, 'audit partitions ensured')`.
  - O worker também chama `ensureAuditPartitions()` ao subir, antes do primeiro batimento. Um erro vira `logger.error({ error }, 'audit partitions not ensured')` e não derruba o worker.

- [ ] **Step 1: Teste que falha:** `ensureAuditPartitions returns 0 when the next 3 months already exist`.
- [ ] **Step 2: Ver falhar.**
- [ ] **Step 3: Implementar e registrar.**
- [ ] **Step 4: Ver passar.**
- [ ] **Step 5: Commit.** Mensagem: `feat(audit): partições da trilha criadas todo mês pelo worker`.

### Task 5: Tarefa virgem e exclusão

**Files:**
- Create: `apps/api/src/modules/tasks/task-pristine.ts`
- Modify:
  - `tasks.service.ts:562-577` (`deleteTask`);
  - `tasks.routes.ts:87` (DELETE com `actorFrom`); nova rota `GET /tasks/:id/actions`;
  - `src/api-docs/work.ts`, `docs/SPEC.md`.
- Test: `apps/api/src/modules/tasks/task-pristine.test.ts`, `task-delete.test.ts`. Atualizar as chamadas antigas, que passam a receber o actor e a nova mensagem 409: `grep -rn "deleteTask(\|regenerateTask(" src --include=*.test.ts` (hoje em `tasks.service.test.ts:466-505` e `recurring-templates.service.test.ts:903-964`).

**Interfaces:**
- Produces:
  - `lockTask(tx: Prisma.TransactionClient, taskId: string): Promise<void>`, que faz `SELECT 1 FROM tasks WHERE id = ${taskId} FOR UPDATE`;
  - `isTaskPristine(tx: Prisma.TransactionClient, taskId: string, opts?: { ignoreRequestId?: string }): Promise<boolean>`;
  - `deleteTask(id: string, organizationId: string, actor: Actor): Promise<{ ok: true }>`;
  - `getTaskActions(id: string, organizationId: string, actor: Actor, scope: StaffScope | null): Promise<{ canDelete: boolean; canReconsider: boolean }>`. A rota passa `await getStaffScope(request)` para `ORG_MEMBER`/`ORG_MANAGER` e `null` para os outros papéis.
- Rotas:
  - `GET /tasks/:id/actions`: preHandler `[requireRole('ORG_ADMIN', 'ORG_MANAGER', 'ORG_MEMBER'), staffScope((r) => ({ taskIds: param(r, 'id') }), 'read')]`;
  - `canDelete`: papel `ORG_ADMIN`/`ORG_MANAGER`, **e** `scope` é `null` ou `assertStaffSees(scope, organizationId, { taskIds: [id] }, 'write')` não lança (`middlewares/staffScope.ts:43`), **e** a tarefa é virgem;
  - `canReconsider`: `ORG_ADMIN` **e** status `DISREGARDED`.

**"Virgem"** — a tarefa NÃO é virgem se tiver qualquer um destes:
- `TaskHistory` com `actorType` em `('user','client')` e `action <> 'created'`;
- `Comment` (inclusive removido);
- `Attachment` (inclusive removido);
- `TaskDeliverable` com `deliveredAt`;
- `TaskApproval`;
- `Protocol`;
- `TaskDocumentRequirement` com `status <> 'PENDING'` ou `attachmentId`;
- `ReceivedDocument` com o `taskId`;
- `NotificationLog` com o `taskId` e `status = 'SENT'`;
- `Task.sourceRequestId` ou `Request.taskId` apontando para ela, exceto o `opts.ignoreRequestId`.

Não contam: histórico `system`, `TaskPause`, `TaskDependency`, entregas e pedidos configurados e não usados.

- [ ] **Step 1: Testes que falham.**
  - `task-pristine.test.ts`:
    - `it.each` com uma linha por condição de "não virgem";
    - `a recurring task born BLOCKED by the system is pristine`;
    - `an OS paused automatically is pristine`;
    - `a configured, unanswered document request keeps it pristine`;
    - `an OS with dependencies is pristine`;
    - `ignoreRequestId lets the request that created it pass`.
  - `task-delete.test.ts`:
    - `deleting a pristine task removes it and records task.deleted with snapshot {title, clientId, boardId, columnTitle, dueDate, assigneeId, competence, recurringTemplateId} and the actor`;
    - `deleting a task with history → 409 with the exact message, nothing recorded`;
    - `a comment created while the delete holds the task lock is not lost`: o comentário concorrente espera o lock, e no fim ou a tarefa existe com o comentário, ou o comentário falhou por FK; nunca os dois somem;
    - `the OS that depended on a deleted task are released`: os dependentes são lidos dentro da transação, antes do delete;
    - `GET /tasks/:id/actions` → `canDelete` e `canReconsider` conforme a regra acima;
    - `ORG_MEMBER → 403 on DELETE`.
- [ ] **Step 2:** Run: `npx vitest run src/modules/tasks/task-pristine.test.ts src/modules/tasks/task-delete.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implementar.** `deleteTask` = `$transaction(async (tx) => ..., { timeout: 15_000 })`, nesta ordem:
  1. `lockTask`;
  2. `isTaskPristine` (senão 409);
  3. ler os dependentes e o board;
  4. snapshot;
  5. `tx.task.delete`;
  6. `recordAudit`.

  Depois da transação: `releaseIfFree` dos dependentes e `syncProcessCompletion`. A checagem antiga de protocolo sai, porque fica coberta por "virgem".
- [ ] **Step 4: Ver passar**, junto com `npx vitest run src/modules/tasks`.
- [ ] **Step 5: Docs.**
  - `work.ts`: `'DELETE /tasks/:id'` com a descrição "Só tarefa sem histórico; com histórico, use Desconsiderar"; nova entrada `'GET /tasks/:id/actions'`.
  - SPEC; `audit:routes && docs:api`; `npx vitest run src/plugins/openapi.test.ts`.
- [ ] **Step 6: Commit.** Mensagem: `feat(tasks): só tarefa sem histórico pode ser excluída, e a exclusão fica na trilha`.

### Task 6: Regenerar com a mesma regra

**Files:**
- Modify:
  - `apps/api/src/modules/recurring-templates/recurring-templates.service.ts:762-830` (`regenerateTask`) e `:868` (`regenerateBulkForTemplate`);
  - `recurring-templates.routes.ts:127` (rota bulk monta o `actor`);
  - `tasks.routes.ts:94`;
  - `work.ts`.
- Test: estender o arquivo de testes de `regenerateTask` (`grep -rl "regenerateTask\|regenerate" src --include=*.test.ts`).

**Interfaces:**
- Produces:
  - `regenerateTask(taskId: string, organizationId: string, actor: Actor)`;
  - `regenerateBulkForTemplate(...)`: a assinatura de hoje, mais `actor: Actor` no fim.

- [ ] **Step 1: Testes que falham.**
  - `regenerating a pristine recurring task born BLOCKED by the system works (refused before)`
  - `regenerating records task.regenerated with the old task snapshot inside the deletion transaction, then task.regenerated_linked {oldTaskId, newTaskId}`
  - `when generation fails after the deletion, task.regenerated is still there and no task.regenerated_linked`: força `generateTaskForAssignment` a dar `FAILED`.
  - `regenerating a task with a comment → 409 (message unchanged)`
  - `bulk regenerate passes the admin as actor to each task`
- [ ] **Step 2: Ver falhar.**
- [ ] **Step 3: Implementar.**
  - Exclusão: `$transaction(async (tx) => ..., { timeout: 15_000 })`, nesta ordem: `lockTask` → `isTaskPristine` → `recurringGenerationLog.deleteMany` → `task.delete` → `recordAudit('task.regenerated', snapshot)`.
  - Depois, `generateTaskForAssignment` como hoje.
  - Em sucesso: transação curta com `recordAudit('task.regenerated_linked', changes { taskId: [old, new] })`.
- [ ] **Step 4: Ver passar.**
- [ ] **Step 5: Catálogo das duas rotas;** `audit:routes && docs:api`.
- [ ] **Step 6: Commit.** Mensagem: `feat(recurring): regenerar segue a regra de tarefa virgem e fica na trilha`.

### Task 7: Desconsiderar com motivo

**Files:**
- Modify:
  - `apps/api/src/modules/tasks/tasks.schema.ts:21-40`;
  - `tasks.service.ts` (`updateTask` ~400, `moveTask` ~155);
  - `requests.service.ts:215-262`;
  - `work.ts`, `docs/SPEC.md`.
- Test: `apps/api/src/modules/tasks/task-disregard.test.ts`; ajustar os testes atuais que desconsideram via PATCH sem motivo (ex.: `src/modules/os/os-deadline.test.ts:120`). A busca é `grep -rn "status: 'DISREGARDED'" src --include=*.test.ts`, e só se ajusta quem passa pela API.

**Interfaces:**
- Produces:
  - `reasonField(message: string)` = `z.string().trim().min(5, message).max(500)`;
  - `reason: reasonField('Informe o motivo para desconsiderar a tarefa').optional()` em `updateTaskSchema` e `moveTaskSchema`;
  - `assertDisregardReason(reason: string | undefined): string`.

- [ ] **Step 1: Testes que falham.**
  - `PATCH status DISREGARDED without reason → 422 "Informe o motivo para desconsiderar a tarefa", nothing changed, no history, no audit`
  - `reason "     " → 422`
  - `PATCH status DISREGARDED with reason → history status_changed with reason; audit task.disregarded with reason and changes {status: [OPEN, DISREGARDED]}`
  - `move to a DISREGARDED column without reason → 422; with reason → moved, history and audit`
  - `ORG_MEMBER in scope can disregard`
  - `cancelling an approved request disregards its task with the request reason`
  - `cancelling checks pristine inside the transaction with the task locked (ignoreRequestId = the request)`
  - `cancelling still refuses a task with a configured, unused document request or deliverable (rule kept from today)`
  - `a status changed between the first read and the lock is seen: history fromValue is the locked status`: a tarefa vai para `DONE` por outra chamada entre a leitura e o `lockTask` (`vi.spyOn` em `lockTask` mudando o status antes de travar). O histórico grava `fromValue = 'DONE'`.
  - `moveTask sees a move made between the first read and the lock`: entre a leitura e o `lockTask`, outra chamada move a tarefa para a coluna de destino. O atalho "mesma coluna" é decidido pela releitura, e o histórico `moved_to` usa a coluna relida como origem.
  - `post-commit effects get the locked previous status`: na mesma corrida do `updateTask`, `afterStatusChange` recebe `'DONE'` como status anterior (`vi.spyOn` no módulo que o exporta).
  - `cancelling a request whose task was already disregarded → 409 "Essa tarefa já foi desconsiderada"`
- [ ] **Step 2: Ver falhar.**
- [ ] **Step 3: Implementar.**
  - **Esta task monta a estrutura da transação** de `updateTask` e `moveTask`; a Task 8 só acrescenta checagens dentro dela.
  - Fora da transação ficam só o que não depende do estado da tarefa: validação do corpo, leitura de coluna de destino e de responsável.
  - **Regra geral:** depois do `lockTask`, nenhum trecho lê o `task` carregado antes. Tudo usa a releitura feita com `tx`.
  - Dentro de `prisma.$transaction(async (tx) => ..., { timeout: 15_000 })`, nesta ordem:
    1. `lockTask`;
    2. reler a tarefa com `tx`: `status`, `columnId` + coluna (`boardId`, `statusEffect`), `completedAt`, `releasedAt`, `priority`, `assigneeId`, `departmentId`, `visibleToClient`;
    3. derivar **dessa** releitura tudo o que hoje vem do `task` antigo. Em `updateTask`:
       - os `historyEntries` (`status_changed`, `priority_changed`, `assigned_to`, `department_changed`);
       - `completedAt`, `columnMove` e `isReopening` (inclusive o `departmentId` da checagem de reabertura);
       - `delayPlan`, `assertReleased`;
       - a condição `!before.visibleToClient && updated.visibleToClient` do `syncProtocolsForTask`.

       Em `moveTask`:
       - o atalho "mesma coluna" (hoje `task.column.id === data.columnId`, ~158), que passa para dentro da transação;
       - `fromColumn` e `nextStatus`;
       - o `departmentId` da checagem de reabertura;
       - o `fromColumn.id` do `placeInColumn`.
    4. checagens de status e motivo;
    5. updates e histórico;
    6. `recordAudit`, por último.
  - Helpers que hoje leem com `prisma` e passam a rodar dentro da transação (`planDelayReasonsOnFinish`, `assertReleased`) recebem `tx` como parâmetro. Assim não pegam uma segunda conexão enquanto a linha está travada.
  - A transação devolve `{ before, updated }`, onde `before` é a releitura. Os efeitos fora do banco seguem depois do commit, como hoje, mas usam `before` no lugar do `task` antigo: `notifyIfBlocked`, `afterStatusChange`, `onTaskAssigned`, `syncProtocolsForTask`, SSE, `releaseIfFree`, `syncProcessCompletion`.
  - `cancelApprovedRequest` sai da transação em array para a interativa, nesta ordem:
    1. `lockTask`;
    2. reler `status` com `tx`; se já estiver `DISREGARDED`, recusar com 409 `Essa tarefa já foi desconsiderada`;
    3. `isTaskPristine(tx, taskId, { ignoreRequestId })`;
    4. **todas** as checagens atuais, sem afrouxar nenhuma e agora com `tx`: histórico ≠ `created` de qualquer autor, comentário, anexo, pedido de documento, entrega. A mensagem 409 é a de hoje;
    5. updates, com `fromValue` = status relido;
    6. `recordAudit`.

    Revisar `requests.service.test.ts:~450` para continuar valendo.
- [ ] **Step 4: Ver passar**, junto com `npx vitest run src/modules/tasks src/modules/requests src/modules/os`.
- [ ] **Step 5: Catálogo e SPEC;** `audit:routes && docs:api`.
- [ ] **Step 6: Commit.** Mensagem: `feat(tasks): desconsiderar exige motivo e fica no histórico e na trilha`.

### Task 8: Reconsiderar só admin

**Files:**
- Create: `apps/api/src/modules/tasks/task-reconsider.ts`, `apps/api/src/modules/tasks/status-writers.test.ts`
- Modify:
  - `tasks.service.ts`, `tasks.routes.ts` (`POST /tasks/:id/reconsider`), `tasks.schema.ts`;
  - `work.ts`: `roles: ['ORG_ADMIN']` em `POST /tasks/:id/reconsider` e a nota de reconsiderar em `PATCH /tasks/:id` e `/move`;
  - `docs/SPEC.md`.
- Test: `apps/api/src/modules/tasks/task-reconsider.test.ts`

**Interfaces:**
- Produces:
  - `reconsiderTaskSchema = z.object({ reason: reasonField('Informe o motivo para reconsiderar a tarefa') })`;
  - `assertCanTouchDisregarded(actor: Actor): void` (403; `actor.role !== 'ORG_ADMIN'`, inclusive `undefined`, é recusado);
  - `assertReconsiderReason(reason: string | undefined): string` (422);
  - `reconsiderTask(id: string, organizationId: string, reason: string, actor: Actor)`:
    - status de antes: `fromValue` do último `status_changed` com `toValue = 'DISREGARDED'`;
    - coluna de antes: o último `moved_to` antes dele;
    - fallback da Review Focus 4;
    - sem `status_changed` para `DISREGARDED` (caso de dados antigos): volta para `OPEN`.
- Rota `POST /tasks/:id/reconsider`: o mesmo preHandler do `PATCH /tasks/:id` (o 403 vem do service).

- [ ] **Step 1: Testes que falham.**
  - `ORG_MANAGER PATCH status OPEN on a DISREGARDED task → 403 with the exact message`
  - `ORG_MEMBER moving a DISREGARDED task to an OPEN column → 403, and to a NONE column → 403`
  - `ORG_ADMIN without reason → 422 "Informe o motivo para reconsiderar a tarefa"`
  - `ORG_ADMIN with reason → status changed, history with reason, audit task.reconsidered`
  - `POST /tasks/:id/reconsider restores the previous status and column`
  - `when that column was deleted → first OPEN column, else first column`
  - `reordering a DISREGARDED task inside its own column needs nothing and works for ORG_MEMBER`
  - `the client is not notified when a task is reconsidered`
  - Em `status-writers.test.ts`, `only allowed files write task status`:
    - varre `src/**/*.ts`, menos `*.test.ts` e `src/test/`;
    - marca o **arquivo** que tenha `.task.(update|updateMany|updateManyAndReturn|upsert|create|createMany)` e também a palavra `status`, ou SQL cru com `UPDATE tasks`/`UPDATE "tasks"`. É por arquivo, não por `data`, porque o `data` pode vir de variável ou spread;
    - exige que todo arquivo encontrado esteja numa lista permitida, com justificativa;
    - lista inicial:
      - `tasks.service.ts` (passa pelas regras);
      - `task-reconsider.ts`;
      - `task-documents.service.ts` (`recalculateTaskStatus` volta cedo se `DISREGARDED`, linha ~540);
      - `requests.service.ts` (só entra em `DISREGARDED`, com motivo);
      - `os.service.ts` (cria OS com status inicial, linha ~67);
      - `recurring-templates.service.ts` (cria a recorrente com status inicial, linha ~401);
      - arquivos que casam só por usar `status` em outro campo entram com a justificativa "não escreve `Task.status`", conferida à mão.
    - Achado novo fora da lista → o teste falha com o arquivo e a linha.
- [ ] **Step 2: Ver falhar.**
- [ ] **Step 3: Implementar.** Em `updateTask`/`moveTask`, dentro da transação e depois de `lockTask`:
  - status atual `DISREGARDED` e muda coluna ou status → `assertCanTouchDisregarded`;
  - o status sai de `DISREGARDED` → `assertReconsiderReason`, `reason` no histórico e `task.reconsidered`.
- [ ] **Step 4: Ver passar.**
- [ ] **Step 5: Catálogo e SPEC;** `audit:routes && docs:api`; `npx vitest run src/plugins/openapi.test.ts src/api-docs`.
- [ ] **Step 6: Commit.** Mensagem: `feat(tasks): só o admin reconsidera tarefa desconsiderada, com motivo`.

### Task 9: Rollback da OS só cobre a transação

**Files:**
- Modify: `apps/api/src/modules/os/os.service.ts:213-220` e `createProcessOS`
- Test: estender o arquivo de testes de `os.service`

- [ ] **Step 1: Teste que falha:** `an AppError after the OS were committed (afterOSCreated) keeps the board and its tasks` (`vi.spyOn` no que `afterOSCreated` chama).
- [ ] **Step 2: Ver falhar.**
- [ ] **Step 3: Implementar.** O `catch` do rollback envolve só a transação que cria as OS. `afterOSCreated` roda depois, fora dele.
- [ ] **Step 4: Ver passar**, junto com `npx vitest run src/modules/os`.
- [ ] **Step 5: Commit.** Mensagem: `fix(os): desfazer a criação de processo nunca tenta apagar OS já gravadas`.

### Task 10a: Telas — motivo e travas na lista e no quadro

**Files:**
- Create: `apps/web/src/components/shared/task-proof/taskReason.ts`
- Modify:
  - `apps/web/src/types/index.ts:156` (`TaskHistory.reason: string | null`; `interface TaskActions { canDelete: boolean; canReconsider: boolean }`);
  - `apps/web/src/pages/app/tasksStatusChange.ts` (`changeTaskStatus`);
  - `apps/web/src/hooks/useBoard.ts`;
  - `apps/web/src/pages/app/Board.tsx:49` e `Tasks.tsx:233` (arrastar desligado para não-admin em tarefa `DISREGARDED`).
- Test: `taskReason.test.ts`, `tasksStatusChange.test.ts` (criar ou estender), `useBoard.test.tsx` (estender)

**Interfaces:**
- Produces:
  - `askDisregardReason(): Promise<string | null>` e `askReconsiderReason(): Promise<string | null>`, com `askText`:
    - títulos "Desconsiderar tarefa" / "Reconsiderar tarefa";
    - rótulo "Motivo";
    - placeholder "Ex.: tarefa gerada em duplicidade";
    - de 5 a 500 caracteres;
  - `changeTaskStatus(taskId: string, from: Task['status'], to: Task['status'])`: ganha o status de origem. O chamador em `Tasks.tsx:~568` passa `task.status`;
  - `withStatusReason<T>(from: Task['status'], to: Task['status'], call: (extra: { reason?: string }) => Promise<T>): Promise<T | null>`:
    - pede o motivo de desconsiderar quando `to === 'DISREGARDED'`;
    - pede o de reconsiderar quando `from === 'DISREGARDED' && to !== 'DISREGARDED'`;
    - devolve `null` se a pessoa cancelar.

  `changeTaskStatus`, `useBoard.moveMutation` e (na Task 10b) o drawer passam todos por `withStatusReason` (combinado com `withDelayReason` quando `to === 'DONE'`).

- [ ] **Step 1: Testes unitários que falham.**
  - `changeTaskStatus to DISREGARDED asks the reason and sends it; cancelling returns false and sends nothing`
  - `changeTaskStatus from DISREGARDED asks the reconsider reason`
  - `dropping a card on a DISREGARDED column (Board and Tasks kanban) asks the reason; cancelling puts the card back`
  - `a DISREGARDED card is not draggable for non-admin and shows "Só o administrador reconsidera"`
- [ ] **Step 2:** Run: `pnpm --filter web test -- taskReason tasksStatusChange useBoard`. Expected: FAIL.
- [ ] **Step 3: Implementar.** Ledger: `Ruling: a API deixa o colaborador reordenar tarefa desconsiderada na própria coluna, mas a tela não deixa arrastar — o cadeado é mais simples de entender — custo: nenhum`.
- [ ] **Step 4: Ver passar.**
- [ ] **Step 5: Commit.** Mensagem: `feat(web): motivo ao desconsiderar e cadeado na tarefa desconsiderada`.

### Task 10b: Telas — detalhe da tarefa, histórico e e2e

**Files:**
- Modify: `apps/web/src/components/shared/TaskDrawer.tsx`:
  - status select ~614 travado para não-admin em tarefa desconsiderada;
  - botão "Reconsiderar";
  - "Excluir tarefa", ligado à query `['task-actions', id]`;
  - histórico ~1193 com o motivo.
- Test: `TaskDrawer` (estender), `apps/web/e2e/flows/task-proof.spec.ts`

**Interfaces:**
- Consumes: `withStatusReason`, `askReconsiderReason` (Task 10a); `GET /tasks/:id/actions` (Task 5); `POST /tasks/:id/reconsider` (Task 8).

- [ ] **Step 1: Testes unitários que falham.**
  - `the status select of a DISREGARDED task is locked for non-admin`
  - `the admin sees "Reconsiderar" and it sends the reason to POST /tasks/:id/reconsider`
  - `"Excluir tarefa" appears only when GET /tasks/:id/actions says canDelete`
  - `history shows "motivo: …" for entries with reason`
- [ ] **Step 2:** Run: `pnpm --filter web test -- TaskDrawer`. Expected: FAIL.
- [ ] **Step 3: Implementar.** A confirmação de excluir diz: "A tarefa ainda não tem histórico e será excluída. Isso fica registrado."
- [ ] **Step 4: Ver passar.**
- [ ] **Step 5: E2E `task-proof.spec.ts`.**
  - Colaborador: desconsidera com motivo e vê o cadeado.
  - Admin: reconsidera com motivo; o histórico mostra os dois motivos; uma tarefa nova sem histórico é excluída pelo drawer.
  - A tarefa a excluir é criada pelo próprio teste, num quadro sem cliente com aviso configurado, para nenhum `NotificationLog` `SENT` existir. O teste confere isso antes de clicar.
  - Run: `pnpm --filter web test:e2e` (sozinho). Expected: tudo verde.
- [ ] **Step 6: Screenshots reais.** Servidores novos, mortos pelo PID no fim. Cobrir:
  - modal de motivo;
  - cartão com cadeado;
  - select travado;
  - Reconsiderar;
  - histórico com motivo;
  - claro e escuro.
- [ ] **Step 7: Commit.** Mensagem: `feat(web): reconsiderar só admin e excluir só tarefa sem histórico no detalhe`.

### Task 11: Fechamento

- [ ] **Step 1:** Suíte completa da API, sozinha: `pnpm --filter api test > <scratch>/api.log 2>&1`. Expected: tudo passa.
- [ ] **Step 2:** `pnpm --filter web test`, `pnpm --filter api exec tsc --noEmit`, `pnpm --filter web exec tsc --noEmit`. Expected: limpos.
- [ ] **Step 3:** `docker build -f apps/api/Dockerfile .` e o build do web. Expected: ok.
- [ ] **Step 4:** Container da imagem nova contra um banco limpo, conferindo:
  - o `migrate deploy` aplica as três migrations (`audit_trail_base`, `task_column_fk_validate`, `audit_schema`) como `node`;
  - o worker loga `audit partitions ensured`;
  - um segundo `migrate deploy` passa limpo.
- [ ] **Step 5:** `docs/tech-debt.md`: tirar "Excluir tarefa apaga o histórico" e registrar o que vai para a Entrega 2:
  - usuário de banco;
  - âncora;
  - cifragem;
  - `task.due_date_changed` / `assignee` / `department`;
  - o resto do catálogo.
- [ ] **Step 6:** Commit `docs(audit): entrega 1 fechada`. Depois, nesta ordem:
  - `db-migration-checker` na migration;
  - `security-auditor` (reconsiderar, excluir, `/actions`);
  - `code-reviewer` da branch, até `REVIEW_RESULT: APPROVED`.
