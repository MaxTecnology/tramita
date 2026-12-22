# Importação de tarefas recorrentes e modelos de OS — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** O administrador do escritório baixa um modelo .xlsx, preenche 4 abas (Recorrentes, OS, Vencimento local, Documentos), vê uma prévia com erros por aba/linha e a próxima data calculada de cada tarefa, e confirma — tudo gravado numa transação, com histórico na tela.

**Architecture:** Módulo novo `apps/api/src/modules/template-imports` (rotas, service, leitor isolado de 4 abas, validação pura, cálculo de datas), tabela `template_imports` (prévia + histórico, Json). A criação de tarefas recorrentes e modelos de OS passa a ter um núcleo `insert*(tx, ...)` com as asserções aceitando `tx`, usado pela tela e pela importação, sob uma trava por escritório (`pg_advisory_xact_lock`). Página web nova em Configurações, com os componentes da importação de clientes.

**Tech Stack:** Fastify 5, Prisma 6, PostgreSQL 16, Zod, exceljs (já no projeto), Vitest; React 19, TanStack Query, msw, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-21-importacao-tarefas-os-design.md`

## Global Constraints

- Só `ORG_ADMIN` em todas as rotas novas; `checkSubscription` nas de escrita (`POST`).
- Nada de worker/fila: confirmação síncrona, **tudo ou nada**, numa transação com `CATALOG_TX` (30 s); espera da trava limitada a 15 s (`lock_timeout`) → 409 claro.
- Campos Json: escrita só por `toJson` (`src/lib/json.ts`), nulo = `Prisma.DbNull`, leitura só por `safeParse` do schema Zod do campo.
- Nome já cadastrado no escritório (tarefa recorrente **ou** modelo de OS, ativo ou não) → linha "já existe, será pulada", nunca alterada; as linhas dela em Vencimento local/Documentos → "ignorada (tarefa pulada)", não erro.
- Comparação de nomes: `normalizeName` de `@/modules/municipalities/municipalities.service` (sem acento, sem maiúscula, espaços colapsados).
- Mesmas regras da tela: schemas Zod `createTemplateSchema` / `createOSModelSchema` + asserções dos services, sem cópia.
- Padrões = `EMPTY_FORM` de `RecurringTemplateForm.tsx`: dia 10 (só se vazio no form — na planilha é obrigatório), roll `NONE`, competência `1`, meta `0`, roll da meta `NONE`, criação dia `20`, criação offset `1`, prioridade `MEDIUM`, cliente vê `true`, concluir sozinho `false`, WhatsApp `true`, e-mail `false`, só locais listados `false`, `isActive: true`. OS: prioridade `MEDIUM`, pede competência `false`, avulsa `true`, processos `false`, cliente vê `true`, concluir quando entregue `false`.
- Limites: arquivo 5 MB (`MAX_IMPORT_FILE_BYTES`), Recorrentes 500 linhas, OS 500, Vencimento local 6.000, Documentos 5.000, 30 colunas por aba, **500 caracteres por célula de texto**; OS nome ≤ 120, descrição ≤ 2.000; `dueRules` ≤ 5.600 por tarefa.
- Prévia expira em **7 dias** (não confirma mais; aparece "Expirada"); o `payload` da expirada é apagado pela limpeza diária.
- Mensagens ao usuário em pt-BR; código, nomes e comentários em inglês; sem `any`/`as unknown`; `AppError`; Prisma só em services; pino com `error: err.name`.
- Migration só aditiva. Rotas novas: catálogo `apps/api/src/api-docs/work.ts` + `roles: ['ORG_ADMIN']`, `pnpm --filter api audit:routes && pnpm --filter api docs:api`, `docs/SPEC.md` no mesmo commit.
- Nunca rodar testes da API em paralelo com outra suíte da API nem com o e2e (banco de teste compartilhado). E2E em 3901/5901.

## Review Focus

1. **Valores como o Excel grava** — dia digitado vira número (`10`), "sim"/"SIM"/"Sim " — a pessoa espera que funcione igual a "Sim"/"10"; qualquer outra coisa ("S", "x", "1") é erro com a coluna. Teste na Task 5.
2. **Semanal com "Nos meses" ou colunas de criação preenchidas** — espera-se que sejam ignoradas (sem erro), e o dia aceite "Segunda"…"Domingo" ou 1–7. Teste na Task 5.
3. **Departamento apagado ou tipo do robô desativado entre a prévia e a confirmação** — espera-se 409 com a prévia nova mostrando o erro, e nada gravado. Teste na Task 7.
4. **Planilha de outro escritório ou modelo antigo/editado (aba renomeada, coluna obrigatória removida)** — espera-se 422 com mensagem clara, nunca uma prévia "vazia". Teste na Task 6.
5. **Nome igual com grafia diferente** ("DCTF Web" × "dctf  web", "Folha" na aba OS e na aba Recorrentes) — espera-se "já existe, será pulada" contra o banco e erro "nome repetido" dentro da planilha. Teste na Task 5.

---

## File Structure

**API — novo módulo `apps/api/src/modules/template-imports/`**
- `template-imports.types.ts` — tipos: `RawCatalog`, `CatalogMeta`, `CatalogContext`, `CatalogPayload`, `CatalogPreview`, `SheetProblem`, `TemplateImportView`, `TemplateImportSummary`.
- `catalog-columns.ts` — nomes de abas e cabeçalhos (fonte única para modelo, leitor e validação), listas de valores (Sim/Não, periodicidade, meses, roll, competência, criação, prioridade, tipo de documento).
- `read-catalog-core.ts` / `read-catalog-worker.ts` / `read-catalog.ts` — leitura isolada das 4 abas + Meta.
- `catalog-template.ts` — gera o .xlsx.
- `validate-catalog.ts` — validação pura: planilha → `CatalogPayload` + problemas.
- `catalog-dates.ts` — próximas datas calculadas para a prévia.
- `template-imports.service.ts` — contexto do banco, prévia, confirmação, histórico, limpeza.
- `template-imports.schema.ts` — `importIdParamsSchema` e os schemas Zod dos campos Json (`catalogPayloadSchema`, `catalogPreviewSchema`, `importResultSchema`), usados para ler de volta o que foi gravado.
- `template-imports.routes.ts` — rotas.

**API — alterados**
- `src/lib/catalog-lock.ts` (novo) — `lockOrgCatalog(tx, organizationId)`, `CATALOG_TX`, `withCatalogLock`.
- `src/lib/json.ts` (novo) — `toJson(value)`, movido de `client-imports.service.ts` (que passa a importá-lo).
- `modules/recurring-templates/recurring-templates.service.ts` — exportar asserções, `db` nos que consultam o banco, `insertTemplate(tx, ...)`, trava em criar/editar.
- `modules/os-models/os-models.service.ts` — exportar `assertModelRules`, `insertOSModel(tx, ...)`, trava em criar/editar.
- `modules/departments/departments.service.ts` — `assertDepartmentBelongsToOrg(..., db = prisma)`.
- `modules/client-imports/read-sheet-core.ts` — extrair `readSheetRows` (sem mudar comportamento; `cellText` já é exportado).
- `modules/client-imports/read-sheet.ts` — extrair `readWorkbookIsolated<T>(workerPath, buffer, opts)` (mesmo limite de concorrência).
- `modules/audit/audit.types.ts` — ação `template_import.confirmed`, `entityType` `'template_import'`.
- `prisma/schema.prisma` + migration `template_imports`.
- `workers/client-imports-purge.cron.ts` — chamar `purgeTemplateImports`.
- `server.ts` — `app.register(templateImportsRoutes, { prefix: '/template-imports' })`.
- `api-docs/work.ts`, `docs/api-inventory.md`, `docs/api/*`, `docs/SPEC.md`.

**Web**
- `apps/web/src/pages/app/settings/TemplateImport.tsx` (+ `.test.tsx`), `templateImportView.ts` (+ `.test.ts`) — página e funções de apresentação.
- `apps/web/src/router.tsx` — rota `settings/template-import` (ORG_ADMIN).
- `apps/web/src/pages/app/settings/RecurringTemplates.tsx`, `OSModels.tsx` — botão "Importar planilha" (as duas páginas já são só ORG_ADMIN). `OSModels.test.tsx` não existe: criar.
- `apps/web/src/types/index.ts` — espelho dos tipos da API: `SheetName`, `RowOutcome`, `SheetProblem`, `NextOccurrence`, `CatalogRowView`, `CatalogPreview`, `TemplateImportView`, `TemplateImportSummary`.
- `apps/web/e2e/flows/template-import.spec.ts`.
- `apps/docs/src/content/docs/escritorio/importar-tarefas-e-os.md`.

---

### Task 1: Regras compartilhadas, núcleo `insert*` com `tx` e trava por escritório

**Files:**
- Create: `apps/api/src/lib/catalog-lock.ts`, `apps/api/src/lib/catalog-lock.test.ts`
- Modify: `apps/api/src/modules/recurring-templates/recurring-templates.service.ts`, `apps/api/src/modules/os-models/os-models.service.ts`, `apps/api/src/modules/departments/departments.service.ts`
- Test: `apps/api/src/modules/recurring-templates/template-insert.test.ts`, `apps/api/src/modules/os-models/os-model-insert.test.ts`

**Interfaces:**
- Produces:
  - `export const CATALOG_TX = { timeout: 30_000 } as const` — opções de `$transaction` de toda gravação que pega a trava (criação/edição na tela e confirmação da importação). O padrão do Prisma (5 s) não cobre ~300 inserções aninhadas mais a espera da trava.
  - `lockOrgCatalog(tx: Prisma.TransactionClient, organizationId: string, lockTimeout = '15s'): Promise<void>` — primeiro `` tx.$executeRaw`SELECT set_config('lock_timeout', ${lockTimeout}::text, true)` `` (as duas instruções com `$executeRaw`, nunca `$queryRaw`: o Prisma não desserializa `void`), depois `` tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'catalog:' + organizationId}::text))` `` (mesmo estilo de `hashtext` já usado no projeto). Se a espera passar do limite, o erro do Postgres (reconhecido por `isLockTimeout(err)` de `audit.service.ts`) vira `AppError(409, 'Outra gravação de tarefas ou OS deste escritório está em andamento. Tente de novo em instantes.')`. O parâmetro `lockTimeout` só existe para o teste (ex.: `'200ms'`).
  - `export async function withCatalogLock<T>(organizationId: string, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T>` — `prisma.$transaction(async (tx) => { await lockOrgCatalog(tx, organizationId); return fn(tx) }, CATALOG_TX)`.
  - `assertDepartmentBelongsToOrg(departmentId: string, organizationId: string, db: Prisma.TransactionClient = prisma, cache?: AssertCache)`
  - `export function assertDayOfPeriodValid(periodicity: string, dueDayOfPeriod: number, generationDayOfPeriod: number): void`
  - `export async function assertDueRulesValid(scope, onlyListedLocations, rules, periodicity, db = prisma)` (assinatura atual, agora exportada)
  - `export async function assertDeliveryObligations(deliveries, organizationId, db: Prisma.TransactionClient = prisma, cache?: AssertCache)` (e `assertObligationTypeAccessible` com `db` e `cache`)
  - `export type NewTemplate` (o tipo já existente, exportado)
  - `export async function insertTemplate(tx: Prisma.TransactionClient, organizationId: string, input: NewTemplate, cache?: AssertCache)` — roda as 4 asserções com `tx` e grava (o corpo atual de `createTemplate`); retorna o mesmo objeto que `createTemplate` retorna hoje.
  - `export function assertModelRules(m: OSModelRules): void` e `export type OSModelRules`
  - `export async function insertOSModel(tx: Prisma.TransactionClient, organizationId: string, data: CreateOSModelBody, cache?: AssertCache)` — idem para OS.
  - `export type AssertCache = { departments: Set<string>; obligations: Set<string> }` em `src/lib/catalog-lock.ts`. `assertDepartmentBelongsToOrg`, `assertDeliveryObligations` e `assertObligationTypeAccessible` recebem `cache?: AssertCache` como último parâmetro (e `insertTemplate`/`insertOSModel` o repassam): id já conferido com sucesso nesta transação não consulta de novo. Sem cache, comportamento atual. Na importação, um cache por confirmação evita centenas de consultas repetidas ao mesmo departamento/tipo.
  - `createTemplate` / `createOSModel` = `withCatalogLock(orgId, (tx) => insert*(tx, orgId, input))`.
  - `updateTemplate` / `updateOSModel`: `lockOrgCatalog` como primeira instrução da transação que já existe, e essa transação passa a usar `CATALOG_TX` (hoje ela não passa opção e fica no padrão de 5 s do Prisma); em `updateOSModel`, mover as asserções de departamento/robô para dentro da transação, com `tx`.

- [ ] **Step 1: Write the failing tests**

`catalog-lock.test.ts`:
```ts
it('a second transaction waits for the office catalog lock', async () => {
  const plan = await createTestPlan()
  const org = await createTestOrg(plan.id)
  let release!: () => void
  const held = prisma.$transaction(async (tx) => {
    await lockOrgCatalog(tx, org.id)
    await new Promise<void>((r) => { release = r })
  })
  await vi.waitFor(() => expect(release).toBeTypeOf('function'))
  let acquired = false
  const second = prisma.$transaction(async (tx) => { await lockOrgCatalog(tx, org.id); acquired = true })
  await new Promise((r) => setTimeout(r, 200))
  expect(acquired).toBe(false)
  release(); await held; await second
  expect(acquired).toBe(true)
})
it('different offices do not wait for each other', async () => { /* org A held, org B acquires within 200 ms */ })
it('gives up with a clear 409 when the lock is held longer than the lock timeout', async () => {
  // hold the lock for org A; second tx calls lockOrgCatalog(tx, org.id, '200ms')
  // → rejects with AppError statusCode 409,
  //   message 'Outra gravação de tarefas ou OS deste escritório está em andamento. Tente de novo em instantes.'
})
```

`template-insert.test.ts`:
```ts
it('insertTemplate inside a rolled-back transaction leaves nothing', async () => {
  // valid input; tx throws after insertTemplate → count of recurringTaskTemplate for org stays 0
})
it('insertTemplate validates the department with the transaction client', async () => {
  // department created inside the same tx (not committed) is accepted by insertTemplate(tx, ...)
})
it('createTemplate waits while the office catalog lock is held', async () => {
  // hold lockOrgCatalog in another tx; createTemplate does not resolve within 200 ms; resolves after release
})
it('the screen keeps the same answers', async () => {
  // POST /recurring-templates: weekly with dueDayOfPeriod 8 → 400 'Periodicidade semanal: dia do vencimento deve ser de 1 (segunda) a 7 (domingo)';
  // department of another org → 404 'Departamento não encontrado'; private obligation of another org → 404 'Obrigação não encontrada'
})
```
```ts
it('with a cache, the same department is read once per transaction', async () => {
  // spy on tx.department.findFirst (or count queries via prisma $on('query') in the test);
  // two insertTemplate calls with the same departmentId and the same cache → one department lookup
})
```
`os-model-insert.test.ts`: mesmos 4 primeiros casos para OS, com as mensagens `'Marque onde essa OS é usada'` (422) e `'OS com robô precisa pedir competência'` (422).

- [ ] **Step 2: Run to verify they fail**

Run: `pnpm --filter api exec vitest run src/lib/catalog-lock.test.ts src/modules/recurring-templates/template-insert.test.ts src/modules/os-models/os-model-insert.test.ts`
Expected: FAIL — `lockOrgCatalog`/`insertTemplate`/`insertOSModel` não existem.

- [ ] **Step 3: Implement** as interfaces acima. Sem mudar mensagens, códigos ou o formato das respostas da tela.

- [ ] **Step 4: Run the new tests and the existing suites of both modules**

Run: `pnpm --filter api exec vitest run src/lib/catalog-lock.test.ts src/modules/recurring-templates src/modules/os-models src/modules/departments`
Expected: PASS (todos, inclusive os já existentes).

- [ ] **Step 5: Commit**
```bash
git add apps/api/src/lib/catalog-lock.ts apps/api/src/lib/catalog-lock.test.ts apps/api/src/modules/recurring-templates apps/api/src/modules/os-models apps/api/src/modules/departments
git commit -m "refactor(api): regras de tarefa recorrente e modelo de OS com tx e trava por escritório"
```

---

### Task 2: Tabela `template_imports` e ação na trilha de auditoria

**Files:**
- Modify: `apps/api/prisma/schema.prisma`, `apps/api/src/modules/audit/audit.types.ts`, `apps/api/src/modules/client-imports/client-imports.service.ts` (passa a importar `toJson`)
- Create: `apps/api/prisma/migrations/<timestamp>_template_imports/migration.sql` (via `pnpm --filter api migrate:dev --name template_imports`), `apps/api/src/lib/json.ts`
- Test: `apps/api/src/modules/template-imports/template-imports.model.test.ts`

**Interfaces:**
- Produces (Prisma):
```prisma
enum TemplateImportStatus { PREVIEW IMPORTED }
model TemplateImport {
  id             String               @id @default(cuid())
  organizationId String
  createdById    String?
  confirmedById  String?
  fileName       String
  fileSha256     String
  status         TemplateImportStatus @default(PREVIEW)
  payload        Json?                // CatalogPayload; null after the preview expired (purge)
  preview        Json                 // CatalogPreview
  recurringToCreate Int
  osToCreate        Int
  skipped           Int
  errors            Int
  result         Json?                // { recurring: {id,name}[], os: {id,name}[] }
  createdAt      DateTime             @default(now())
  confirmedAt    DateTime?
  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  createdBy    User?        @relation("TemplateImportCreatedBy", fields: [createdById], references: [id], onDelete: SetNull)
  confirmedBy  User?        @relation("TemplateImportConfirmedBy", fields: [confirmedById], references: [id], onDelete: SetNull)
  @@index([organizationId, createdAt])
  @@map("template_imports")
}
```
"Expirada" é calculada na leitura (`status = PREVIEW` e `createdAt` < agora − 7 dias), não gravada.
- Audit: `AuditAction` += `'template_import.confirmed'`; `AuditEvent.entityType: 'task' | 'template_import'`.
- `src/lib/json.ts`: `export function toJson(value: object): Prisma.InputJsonValue` — o mesmo corpo de `client-imports.service.ts:232` (`const parsed: Prisma.InputJsonValue = JSON.parse(JSON.stringify(value)); return parsed`), movido; `client-imports.service.ts` importa daqui. Toda escrita nos campos Json de `TemplateImport` passa por `toJson`; Json nulo é sempre `Prisma.DbNull`. Toda leitura passa pelo `safeParse` do schema Zod do campo (Task 6); falha de leitura → `AppError(500, 'Importação com dados inválidos.')` e log `template_import.invalid_json` com o id (nunca o conteúdo).

- [ ] **Step 1: Write the failing test** — `template-imports.model.test.ts`: cria um `TemplateImport` com `payload`/`preview` Json e lê de volta; apagar a organização apaga a importação; apagar o usuário deixa `createdById` nulo; `recordAudit(tx, actor, { action: 'template_import.confirmed', entityType: 'template_import', entityId: imp.id, organizationId: org.id, clientId: null, summary: 'Importou 2 tarefas recorrentes e 1 modelo de OS' })` grava em `audit.events` e `audit.verify_chain(org.id)` continua `ok`.
- [ ] **Step 2: Run** `pnpm --filter api exec vitest run src/modules/template-imports/template-imports.model.test.ts` → FAIL (modelo não existe). (`toJson` é só um movimento de código: coberto pela suíte de client-imports no Step 4.)
- [ ] **Step 3: Implement** — schema, `pnpm --filter api migrate:dev --name template_imports` (sem `--` antes de `--name`), relações em `Organization`/`User`, tipos de auditoria. Conferir que a migration só tem `CREATE TYPE`, `CREATE TABLE`, `CREATE INDEX` e FKs.
- [ ] **Step 4: Run** o mesmo comando + `pnpm --filter api exec vitest run src/modules/client-imports` → PASS; `pnpm --filter api exec tsc --noEmit` → sem erros.
- [ ] **Step 5: Commit** `feat(api): tabela de importações de tarefas e OS`

---

### Task 3: Leitura isolada das 4 abas

**Files:**
- Create: `template-imports/catalog-columns.ts`, `template-imports/template-imports.types.ts`, `template-imports/read-catalog-core.ts`, `template-imports/read-catalog-worker.ts`, `template-imports/read-catalog.ts`
- Modify: `client-imports/read-sheet-core.ts` (extrair `readSheetRows`), `client-imports/read-sheet.ts` (extrair `readWorkbookIsolated`)
- Test: `template-imports/read-catalog.test.ts`; rodar também `client-imports/read-sheet.test.ts`

**Interfaces:**
- Produces:
  - `catalog-columns.ts`: `export const SHEETS = { recurring: 'Recorrentes', os: 'OS', local: 'Vencimento local', documents: 'Documentos', instructions: 'Instruções', lists: 'Listas', meta: 'Meta' } as const`; `export const RECURRING_COLUMNS`, `OS_COLUMNS`, `LOCAL_COLUMNS`, `DOCUMENT_COLUMNS` (arrays de cabeçalhos exatamente como na spec, obrigatórios com `*`); `export const SHEET_ROW_LIMITS = { Recorrentes: 500, OS: 500, 'Vencimento local': 6000, Documentos: 5000 }`; `export const MAX_CATALOG_COLUMNS = 30`; `export const TEMPLATE_VERSION = '1'`.
  - `catalog-columns.ts` também: `export type SheetName = 'Recorrentes' | 'OS' | 'Vencimento local' | 'Documentos'` (usado por todas as tasks seguintes).
  - `types`: `export interface CatalogMeta { organizationId: string; version: string }`; `export interface RawCatalogSheet { headers: string[]; rows: RawRow[] }` (reusa `RawRow` de client-imports); `export interface RawCatalog { meta: CatalogMeta | null; sheets: Record<SheetName, RawCatalogSheet | null> }`.
  - `read-sheet-core.ts`: `export function readSheetRows(sheet: ExcelJS.Worksheet, opts: { maxRows: number; maxColumns: number; tooManyRows: string; tooManyColumns: string; padFor?: (header: string, value: ExcelJS.CellValue) => number | undefined }): { headers: string[]; rows: RawRow[] }`; `parseWorkbook` passa a usá-la (comportamento igual).
  - `read-sheet.ts`: `export async function readWorkbookIsolated<T>(workerPath: URL, buffer: Buffer, opts: { timeoutMs?: number; logEvent: string }): Promise<T>`; `readImportSheet` passa a usá-la. O contador de concorrência (2) é compartilhado pelas duas importações.
  - `read-catalog-core.ts`: `export function readCatalogMeta(workbook: ExcelJS.Workbook): CatalogMeta | null` — novo (o `readMeta` de client-imports é privado e só conhece a chave dele); lê a aba `Meta` com `cellText` (já exportado de `read-sheet-core.ts`); aba ausente ou sem `organizationId` → `null`.
  - `parseCatalogWorkbook(data: Uint8Array): Promise<RawCatalog>` — guarda de zip, lê as 4 abas (ausente → `null`, quem decide é a validação), cabeçalhos repetidos ignorados como hoje, linha vazia ignorada; excesso de linhas → `UserFacingSheetError('A aba "<aba>" tem mais de <N> linhas.')`.
  - `readCatalogWorkbook(buffer: Buffer, opts?: { timeoutMs?: number }): Promise<RawCatalog>`.

- [ ] **Step 1: Write the failing tests** (`read-catalog.test.ts`, workbooks montados com exceljs no teste):
  - lê as 4 abas e a Meta (`organizationId`, `version`) com cabeçalhos e células como texto; número `10` vira `'10'`;
  - aba ausente → `sheets['Documentos'] === null`;
  - fórmula numa célula → coluna em `invalidColumns`;
  - 501 linhas em Recorrentes → 422 `'A aba "Recorrentes" tem mais de 500 linhas.'` (via `readCatalogWorkbook`);
  - arquivo que não é xlsx → 422 com a mensagem de `READING_FAILED`.
- [ ] **Step 2: Run** `pnpm --filter api exec vitest run src/modules/template-imports/read-catalog.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm --filter api exec vitest run src/modules/template-imports/read-catalog.test.ts src/modules/client-imports` → PASS.
- [ ] **Step 5: Commit** `feat(api): leitura isolada da planilha de tarefas e OS`

---

### Task 4: Modelo .xlsx do escritório

**Files:**
- Create: `template-imports/catalog-template.ts`, `template-imports/catalog-template.test.ts`
- Modify: `template-imports/template-imports.types.ts`

**Interfaces:**
- Consumes: `SHEETS`, `*_COLUMNS`, `TEMPLATE_VERSION` (Task 3); `safeCellText` (client-imports).
- Produces:
  - `export interface CatalogObligationOption { id: string; label: string }`
  - `export function obligationLabel(t: { code: string; name: string; organizationId: string | null }, globalCodes: Set<string>): string` — `` `${code} – ${name}` `` e, se `organizationId` não for nulo e o código estiver em `globalCodes`, `` `${code} – ${name} (do escritório)` ``.
  - `export async function buildCatalogTemplate(organizationId: string, ctx: { departments: { id: string; name: string }[]; obligations: CatalogObligationOption[] }): Promise<Buffer>` — abas na ordem Instruções, Recorrentes, OS, Vencimento local, Documentos; `Listas` oculta; `Meta` `veryHidden` com `organizationId` e `version`; listas suspensas (Departamento, Periodicidade, Nos meses, roll, Refere-se a, Do, Prioridade, Sim/Não, UF, Tipo do documento, Tipo do robô); textos via `safeCellText`. Colunas "Tarefa"/"Tarefa ou OS" sem lista (texto conferido na prévia — decisão deixada ao builder pela spec; ficar no texto livre).

- [ ] **Step 1: Write the failing tests:** gera com 2 departamentos e 2 tipos (um global `DAS`, um do escritório `DAS`) → o workbook tem as abas na ordem acima; `Meta` traz o `organizationId`; a coluna Departamento de Recorrentes valida contra a lista com os 2 nomes; a lista do robô contém `'DAS – Simples (do escritório)'` e `'DAS – Documento de Arrecadação do Simples'`; departamento chamado `=1+1` é gravado como texto (não fórmula).
- [ ] **Step 2: Run** `pnpm --filter api exec vitest run src/modules/template-imports/catalog-template.test.ts` → FAIL.
- [ ] **Step 3: Implement** (reaproveitar o padrão de `listValidation`/`dataValidations` de `client-imports/template.ts`; extrair para um helper comum se ficar duplicado).
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(api): modelo de planilha de tarefas e OS`

---

### Task 5: Validação pura da planilha

**Files:**
- Create: `template-imports/validate-catalog.ts`, `template-imports/validate-catalog.test.ts`
- Modify: `template-imports/template-imports.types.ts`

**Interfaces:**
- Consumes: `RawCatalog`, `SheetName`, colunas (Task 3), `normalizeName`, `NewTemplate` / `CreateOSModelBody`.
- Produces:
```ts
// SheetName comes from catalog-columns.ts (Task 3)
export interface SheetProblem { sheet: SheetName | null; rowNumber: number | null; column: string | null; message: string; level: 'error' | 'warning' }
export type RowOutcome = 'create' | 'skip' | 'ignored' | 'error'
export interface CatalogContext {
  organizationId: string
  departmentsByName: Map<string, string>          // normalizeName(name) → id
  obligationsByLabel: Map<string, string>         // normalized label → id; only isActive types, global or of this office
  existingNames: Set<string>                      // normalizeName of every recurring title and OS name of the office
  cities: Map<string, number>                     // `${normalizeName(city)}/${UF}` → ibgeCode; the service loads it with ONE
                                                  // municipality.findMany({ where: { uf: { in: ufs } } }) over the UFs typed, keyed by normalizeName (no query per row)
}
export interface CatalogRecurringItem { rowNumber: number; name: string; input: NewTemplate }
export interface CatalogOSItem { rowNumber: number; name: string; input: CreateOSModelBody }
export interface CatalogPayload { recurring: CatalogRecurringItem[]; os: CatalogOSItem[] }
export interface CatalogRowView { sheet: SheetName; rowNumber: number; name: string; outcome: RowOutcome }
export interface CatalogValidation { payload: CatalogPayload; rows: CatalogRowView[]; problems: SheetProblem[] }
export function cityKeysOf(raw: RawCatalog): { name: string; uf: string }[]   // every "Nome/UF" typed, for the service to resolve
export function validateCatalog(raw: RawCatalog, ctx: CatalogContext): CatalogValidation
```
Regras (spec, "Regras de validação" e tabelas das abas): cabeçalhos por nome; aba Recorrentes ou OS ausente, Meta de outro escritório ou versão diferente → `AppError(422, ...)` (`'Esta planilha é de outro escritório. Baixe o modelo de novo.'`, `'Modelo desatualizado. Baixe o modelo de novo.'`, `'A planilha não segue o modelo: falta a aba "<aba>".'`, `'A aba "<aba>" não tem a coluna "<coluna>".'`); Sim/Não sem diferença de maiúscula/espaço; dia aceita número ou (semanal) `Segunda`…`Domingo`; "Nos meses" obrigatório em trimestral/anual, ignorado em mensal/semanal; abrangência deduzida; linha de Vencimento local com UF **e** Cidade ou nenhum → erro; cidade fora de `ctx.cities` → `'Cidade não encontrada em <UF>.'`; "É guia"/"Tipo do robô" em "Pedido ao cliente" → erro; célula > 500 caracteres → `'Texto acima de 500 caracteres.'`; mais de 5.600 linhas de Vencimento local para a mesma tarefa → erro na linha da tarefa `'Mais de 5.600 locais para a mesma tarefa.'` (o mesmo teto de `createTemplateSchema`, dito em pt-BR antes do Zod); nome repetido entre Recorrentes e OS juntas → erro nas duas linhas; nome em `existingNames` → `skip` e linhas dependentes → `ignored`; referência a nome ausente da planilha → erro. Linhas `create` viram `input` com os padrões da Global Constraints; `position` pela ordem das linhas.

- [ ] **Step 1: Write the failing tests** — um `describe` por regra acima, com `RawCatalog` montado à mão, incluindo os da Review Focus:
  - `'10'` e `'Sim '`/`'sim'` aceitos; `'S'` em "Cliente vê" → `{ sheet: 'Recorrentes', column: 'Cliente vê (Sim)', message: 'Use Sim ou Não.' }`;
  - semanal com `Dia do vencimento: 'Quarta'` → `dueDayOfPeriod: 3`; "Nos meses" preenchido em semanal → sem problema e ignorado;
  - `'DCTF Web'` com `existingNames` contendo `normalizeName('dctf  web')` → `outcome: 'skip'` e documentos dela `ignored`;
  - `'Folha'` em Recorrentes e em OS → erro `'Nome repetido na planilha (também na aba OS).'` nas duas;
  - trimestral `'Fev, Mai, Ago, Nov'` → `dueMonthAnchor: 2`; trimestral sem "Nos meses" → erro;
  - Vencimento local só com UF → `dueScope: 'STATE'`; UF + cidade em linhas diferentes da mesma tarefa → erro `'Use só estados ou só cidades para a mesma tarefa.'`;
  - documento entregue com rótulo do robô → `obligationTypeId`; rótulo que não está em `obligationsByLabel` (ex.: tipo desativado, fora do contexto) → erro `'Tipo do robô não encontrado.'`; documentos em ordem → `position` 0, 1;
  - 5.601 linhas de Vencimento local para a mesma tarefa → erro `'Mais de 5.600 locais para a mesma tarefa.'`.
- [ ] **Step 2: Run** `pnpm --filter api exec vitest run src/modules/template-imports/validate-catalog.test.ts` → FAIL.
- [ ] **Step 3: Implement** (pura, sem Prisma).
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(api): validação da planilha de tarefas e OS`

---

### Task 6: Datas calculadas, contexto do banco e prévia

**Files:**
- Create: `template-imports/catalog-dates.ts`, `template-imports/catalog-dates.test.ts`, `template-imports/template-imports.service.ts`, `template-imports/template-imports.schema.ts`, `template-imports/template-imports.routes.ts`, `template-imports/template-imports.preview.test.ts`, `src/test/template-import-helpers.ts`
- Modify: `template-imports/template-imports.types.ts`, `server.ts`, `api-docs/work.ts`, `docs/SPEC.md` (+ regenerados)

**Interfaces:**
- Consumes: Tasks 1, 2 (`toJson`), 3, 4, 5; `recurrence-dates.ts`; `resolveDueRule` (`recurrence-location.ts`); `loadHolidaySet`.
- Produces:
```ts
// catalog-dates.ts
export type NextOccurrence =
  | { place: string | null; noTask: false; dueDate: string; competence: string; createdOn: string; target: string | null; bornLate: boolean }
  | { place: 'demais locais'; noTask: true }
export function nextOccurrences(input: NewTemplate, today: Date, holidays: HolidaySet, placeNames: Map<number, string>): NextOccurrence[]
// one entry per due rule plus one for the default: place null when FEDERAL, 'demais locais' when STATE/CITY;
// when onlyListedLocations, the default entry is { place: 'demais locais', noTask: true }, so the screen can say
// "demais locais: sem tarefa".
// The day/roll of each entry comes from resolveDueRule (same function generation uses) with a synthetic
// client located in that UF/city — never re-implemented here.
// `today` is `new Date()` in the service, exactly as manual generation computes it.
// weekly via computeCompetencesToGenerate/computeDueDate; others via computeNextDueMonth/computeDueDateFromMonth/
// computeCompetenceFromDueMonth/computeTargetDate. Dates as 'YYYY-MM-DD'; competence 'YYYY-MM' (weekly: Monday date).

// service
export interface CatalogPreview { rows: CatalogRowView[]; problems: SheetProblem[]; next: Record<number, NextOccurrence[]> } // keyed by Recorrentes rowNumber
export interface TemplateImportView {
  id: string; fileName: string; status: 'PREVIEW' | 'IMPORTED' | 'EXPIRED'; createdAt: string; confirmedAt: string | null
  createdBy: string | null; confirmedBy: string | null
  counts: { recurringToCreate: number; osToCreate: number; skipped: number; errors: number }
  canConfirm: boolean; preview: CatalogPreview; result: { recurring: { id: string; name: string }[]; os: { id: string; name: string }[] } | null
}
export type TemplateImportSummary = Omit<TemplateImportView, 'preview' | 'result' | 'canConfirm'>
export async function getCatalogTemplate(organizationId: string): Promise<Buffer>            // 409 'Cadastre ao menos um departamento antes de importar.' without departments
export async function buildCatalogContext(db: Prisma.TransactionClient, organizationId: string, cityKeys: { name: string; uf: string }[]): Promise<CatalogContext>
// departments of the office; obligation types with isActive: true and OR [{ organizationId: null }, { organizationId }]
// (labels via obligationLabel, Task 4); existing names = every recurring title + OS name of the office (active or not);
// cities = ONE municipality.findMany({ where: { uf: { in: distinct UFs } } }) mapped by `${normalizeName(name)}/${uf}`
export async function checkServiceRules(db: Prisma.TransactionClient, organizationId: string, v: CatalogValidation): Promise<CatalogValidation>
// runs createTemplateSchema/createOSModelSchema.safeParse + assertDayOfPeriodValid + assertDueRulesValid(db) +
// assertDepartmentBelongsToOrg(db) + assertDeliveryObligations(db) / assertModelRules on each 'create' item;
// an AppError or Zod issue becomes a SheetProblem on that row (message as the screen shows it) and the row becomes 'error'
export async function createPreview(organizationId: string, userId: string, fileName: string, buffer: Buffer): Promise<TemplateImportView>
// writes payload/preview through toJson; payload = Prisma.DbNull when nothing to create
export async function getImport(id: string, organizationId: string): Promise<TemplateImportView>   // 404 'Importação não encontrada' for another office
export async function listImports(organizationId: string): Promise<TemplateImportSummary[]>       // 50 most recent
```
`template-imports.schema.ts`: `importIdParamsSchema`; `catalogPayloadSchema = z.object({ recurring: z.array(z.object({ rowNumber: z.number().int(), name: z.string(), input: createTemplateSchema })), os: z.array(z.object({ rowNumber: z.number().int(), name: z.string(), input: createOSModelSchema })) })`; `catalogPreviewSchema` (rows, problems, next — espelho dos tipos acima); `importResultSchema`. `getImport`/`listImports` leem `preview`/`result` com `safeParse` (falha → 500 da Task 2).
`export const PREVIEW_TTL_DAYS = 7`. `canConfirm` = `status === 'PREVIEW'`, não expirada, `errors === 0` e `recurringToCreate + osToCreate > 0`. `fileSha256` = sha256 hex do buffer. Aviso `bornLate` vira `SheetProblem` `level: 'warning'` com `'A tarefa seria criada depois do próprio vencimento.'`.

- [ ] **Step 1: Write the failing tests**
  - `catalog-dates.test.ts`: para mensal (dia 15, competência mês anterior, criação dia 20 do mês anterior), trimestral, anual, semanal e estadual com 2 UFs, `nextOccurrences` bate com o esperado montado chamando diretamente as funções de `recurrence-dates.ts` (as mesmas que o cron de geração usa) para o mesmo `today`; feriado do escritório no vencimento com roll `FORWARD` adia; `generationMonthOffset 0` e criação dia 25 com vencimento dia 10 → `bornLate: true`; `onlyListedLocations` com 1 UF → uma entrada da UF e uma `{ place: 'demais locais', noTask: true }`.
  - **prévia = geração de verdade** (em `template-imports.preview.test.ts`): importa (via service, sem HTTP) uma mensal estadual com regra para SP, cria um cliente de SP atendido pelo departamento da tarefa (vínculo cliente-departamento, exigido por `assertDepartmentServesClient`), vincula com `createAssignment` e roda `generateManually` no mesmo dia (`vi.setSystemTime`); o `dueDate` da tarefa gerada é igual ao `dueDate` da entrada `SP` da prévia.
  - `template-imports.preview.test.ts` (via HTTP, helper novo em `src/test/template-import-helpers.ts`: `catalogOffice()`, `catalogTemplate(auth)`, `fillCatalog(wb, { recurring?, os?, local?, documents? })`, `uploadCatalog(auth, buffer)`):
    - planilha válida → 201, `status: 'PREVIEW'`, `counts`, `canConfirm: true`, `preview.next[2]` com a data esperada; registro em `template_imports` com `createdById` e `fileSha256`;
    - **Review Focus 4:** modelo de outro escritório → 422 `'Esta planilha é de outro escritório. Baixe o modelo de novo.'`; aba "OS" renomeada → 422 `'A planilha não segue o modelo: falta a aba "OS".'`;
    - OS com robô sem "Pede competência" → erro na linha com `'OS com robô precisa pedir competência'` (regra do service chegando à prévia); cidade inexistente → erro na linha;
    - `GET /template-imports/:id` de outro escritório → 404; `GET /template-imports/template` sem departamento → 409;
    - tipo do robô inativo não entra na lista do modelo e, digitado na planilha, dá erro na linha;
    - 3 cidades de 2 UFs na aba Vencimento local → uma só consulta a `municipality` (contar com `prisma.$on('query')` ou spy em `municipality.findMany`).
- [ ] **Step 2: Run** `pnpm --filter api exec vitest run src/modules/template-imports/catalog-dates.test.ts src/modules/template-imports/template-imports.preview.test.ts` → FAIL.
- [ ] **Step 3: Implement** `catalog-dates.ts` e o service (preview), e as rotas `GET /template`, `POST /`, `GET /`, `GET /:id` em `template-imports.routes.ts` (padrão de `client-imports.routes.ts`: multipart 5 MB, `requireRole('ORG_ADMIN')` no hook, `checkSubscription` no POST, rate limits `organizationRateLimit(30, '1 hour', 'catalog-import-template')`, `(10, '1 hour', 'catalog-import-upload')`, mimetype xlsx → senão 422 `'Envie o modelo em .xlsx'`); registrar em `server.ts`; catálogo `api-docs/work.ts` (`roles: ['ORG_ADMIN']`, `upload` no POST), `audit:routes` + `docs:api`; `docs/SPEC.md`.
- [ ] **Step 4: Run** os testes acima + `pnpm --filter api exec vitest run src/plugins/openapi.test.ts src/api-docs` → PASS.
- [ ] **Step 5: Commit** `feat(api): prévia da importação de tarefas e OS`

---

### Task 7: Confirmação tudo ou nada, auditoria e limpeza

**Files:**
- Modify: `template-imports/template-imports.service.ts`, `template-imports/template-imports.routes.ts`, `workers/client-imports-purge.cron.ts`, `api-docs/work.ts`, `docs/SPEC.md` (+ regenerados)
- Test: `template-imports/template-imports.confirm.test.ts`, `workers/client-imports-purge.cron.test.ts`

**Interfaces:**
- Consumes: Tasks 1 (`lockOrgCatalog`, `CATALOG_TX`, `AssertCache`, `insert*`, asserções), 2 (`toJson`, auditoria), 5, 6 (`buildCatalogContext`, `catalogPayloadSchema`, `getImport`, `nextOccurrences`); `resolveActorName`, `toAuditActor`, `recordAudit`.
- Produces:
  - `export async function revalidatePayload(db: Prisma.TransactionClient, organizationId: string, payload: CatalogPayload): Promise<{ payload: CatalogPayload; rows: CatalogRowView[]; problems: SheetProblem[] }>` — confere de novo **só os itens `create` gravados**, contra o banco de agora:
    - nome: `normalizeName(name)` presente em títulos de recorrentes/nomes de OS do escritório → linha vira `skip` e as dependentes (`ignored`) somem do payload junto com o item;
    - regras: `createTemplateSchema.safeParse` / `createOSModelSchema.safeParse` do `input` e as asserções com `db` (`assertDayOfPeriodValid`, `assertDueRulesValid`, `assertDepartmentBelongsToOrg`, `assertDeliveryObligations`, `assertModelRules`), cada uma num `try` por item: `AppError` ou issue do Zod → `SheetProblem` `level: 'error'` na linha, com a mensagem como a tela mostra, e a linha vira `error`;
    - devolve o payload com os itens que continuam `create`.
  - **"Mudou?"** = comparar, entre o `preview` gravado e o resultado da revalidação, só a lista `(sheet, rowNumber, outcome)` das linhas que eram `create` e os problemas `level: 'error'`. Avisos, `bornLate` e `next` não entram (datas mudam com o dia e não invalidam nada).
  - `export async function confirmImport(id: string, organizationId: string, actor: Actor): Promise<TemplateImportView>`:
    1. Antes da transação: `const actorName = await resolveActorName(actor.id, actor.type)` (como em `regenerateTask`).
    2. `prisma.$transaction(async (tx) => { ... }, CATALOG_TX)`:
       - `SELECT id FROM template_imports WHERE id = $1 AND "organizationId" = $2 FOR UPDATE` (404 `'Importação não encontrada'`); lê a linha; `status !== 'PREVIEW'` → 409 `'Esta importação já foi confirmada.'`; expirada → 409 `'A prévia expirou. Envie a planilha de novo.'`;
       - `lockOrgCatalog(tx, organizationId)`;
       - `catalogPayloadSchema.safeParse(row.payload)` (falha → 500 da Task 2);
       - `revalidatePayload(tx, ...)`; **mudou** → `update` de `preview` (problemas novos somados aos que já existiam, `next` recalculado), contagens e `payload` (itens restantes, ou `Prisma.DbNull` se nenhum), tudo via `toJson`, e **retorna `{ changed: true }`** — a transação faz commit, assim a prévia nova fica gravada;
       - não mudou → um `const cache: AssertCache = { departments: new Set(), obligations: new Set() }`; `insertTemplate(tx, organizationId, item.input, cache)` para cada recorrente, `insertOSModel(tx, organizationId, item.input, cache)` para cada OS; `update` para `IMPORTED`, `confirmedById`, `confirmedAt`, `result` (`toJson`), `payload: Prisma.DbNull`; `recordAudit(tx, toAuditActor(actor, actorName), { action: 'template_import.confirmed', entityType: 'template_import', entityId: id, organizationId, clientId: null, summary: 'Importou N tarefas recorrentes e M modelos de OS', snapshot: { fileName, fileSha256, recurring: names, os: names } })`; retorna `{ changed: false }`.
    3. Depois da transação: `changed` → `throw new AppError(409, 'Algo mudou desde a prévia. Confira a prévia atualizada antes de importar.')`; senão `return getImport(id, organizationId)`.
    - Erro de trava (`lockOrgCatalog`) já sai como o 409 da Task 1; qualquer outra falha dentro da transação → rollback, importação continua `PREVIEW`.
  - Rota `POST /:id/confirm` (`checkSubscription`, `organizationRateLimit(10, '1 hour', 'catalog-import-confirm')`, `actorFrom(request)`).
  - `export async function purgeTemplateImports(now?: Date): Promise<{ payloads: number }>` — `payload = null` (`Prisma.DbNull`) nas `PREVIEW` com `createdAt` < now − 7 dias; chamada por `client-imports-purge.cron.ts` junto da limpeza atual.

- [ ] **Step 1: Write the failing tests** (`template-imports.confirm.test.ts`):
  - confirma → 200, cria as tarefas recorrentes (com `dueRules`, `documentRequests`, `documentDeliveries` e `position`) e os modelos de OS do payload; `status: 'IMPORTED'`; `result` com ids; evento `template_import.confirmed` em `audit.events`;
  - **tudo ou nada:** com `insertOSModel` forçado a falhar no 2º item (spy em `os-models.service`), nada fica gravado e a importação continua `PREVIEW`;
  - **Review Focus 3:** departamento usado apagado entre a prévia e a confirmação → 409 com a mensagem de "Algo mudou", `getImport` mostra a linha com erro, nada criado; tipo do robô desativado → idem;
  - tarefa com mesmo nome criada na tela entre prévia e confirmação → 409 e a linha passa a `skip`; **depois do 409, `getImport` já mostra a prévia nova** (gravada) e uma **segunda confirmação** cria só os itens restantes (200);
  - só um aviso mudou (ex.: `vi.setSystemTime` para outro mês, `next`/`bornLate` diferentes) → **não** é 409, confirma normalmente;
  - confirmação dupla simultânea (`Promise.all` de duas) → uma 200 e uma 409 `'Esta importação já foi confirmada.'`, tarefas criadas uma vez só;
  - prévia com 8 dias → 409 `'A prévia expirou. Envie a planilha de novo.'`;
  - **volume:** 150 recorrentes (cada uma com 3 locais e 2 documentos) + 150 OS → confirma sem estourar o tempo da transação (200, 300 criados); confirmação com a trava do escritório presa em outra transação espera e conclui quando ela é liberada (o 409 por limite de espera já é testado na Task 1);
  - `ORG_MANAGER` e `ORG_MEMBER` → 403 em todas as rotas; outro escritório → 404.
  - `client-imports-purge.cron.test.ts`: prévia de 8 dias tem `payload` zerado; importada e prévia de 1 dia ficam intactas.
- [ ] **Step 2: Run** `pnpm --filter api exec vitest run src/modules/template-imports/template-imports.confirm.test.ts src/workers/client-imports-purge.cron.test.ts` → FAIL.
- [ ] **Step 3: Implement**; catálogo da API + `audit:routes` + `docs:api` + `docs/SPEC.md` (seção da importação de tarefas e OS: rotas, papéis, 409s).
- [ ] **Step 4: Run** os testes acima e a suíte inteira da API, sozinha: `pnpm --filter api test` → PASS.
- [ ] **Step 5: Commit** `feat(api): confirmação da importação de tarefas e OS`

---

### Task 8: Tela de importação

**Files:**
- Create: `apps/web/src/pages/app/settings/TemplateImport.tsx`, `TemplateImport.test.tsx`, `templateImportView.ts`, `templateImportView.test.ts`
- Modify: `apps/web/src/router.tsx`, `apps/web/src/types/index.ts`, `RecurringTemplates.tsx` (+ `RecurringTemplates.test.tsx`), `OSModels.tsx`
- Create também: `OSModels.test.tsx` (não existe hoje). Não há teste de rotas no web (nem de `ProtectedRoute`) e o e2e não tem gerente: a barreira real é o 403 da API (Task 7); a rota usa o mesmo `ADMIN_ROLES` das vizinhas, conferido na revisão.

**Interfaces:**
- Consumes: rotas `GET /template-imports/template`, `POST /template-imports`, `GET /template-imports`, `GET /template-imports/:id`, `POST /template-imports/:id/confirm`; tipos `TemplateImportView`/`TemplateImportSummary` (espelho da Task 6).
- Produces:
  - `templateImportView.ts`: `statusLabel(s): 'Prévia' | 'Importada' | 'Expirada'`; `problemsBySheet(view): Record<SheetName, SheetProblem[]>`; `confirmLabel(counts): string` (`'Importar 3 tarefas e 2 OS'`, singular/plural; só tarefas → `'Importar 3 tarefas'`); `nextLine(o: NextOccurrence): string` (`'vence 15/01/2027 · competência 12/2026 · criada em 20/12/2026'`, com `place` na frente quando houver; `noTask` → `'demais locais: sem tarefa'`).
  - Rota `settings/template-import` com `ProtectedRoute allowedRoles={ADMIN_ROLES}` (`['ORG_ADMIN']`); botão **"Importar planilha"** em Tarefas recorrentes e Modelos de OS (as duas páginas já são `ADMIN_ROLES`, então o botão não precisa de checagem própria).
  - Página: passo 1 "Baixar modelo" (409 → mensagem com link para Configurações › Departamentos), passo 2 enviar (`FilePicker`, `.xlsx`), passo 3 prévia por aba com contadores (a criar / puladas / erros), cada problema com aba, linha e coluna, próxima data de cada tarefa; botão `confirmLabel` desabilitado se `!canConfirm`; 409 na confirmação → recarrega a importação e mostra toast com a mensagem da API; importada → lista do que foi criado com links (`/app/settings/recurring-templates/:id/manage` e `/app/settings/os-models/:id/edit`, as rotas que existem no `router.tsx`); histórico abaixo (`ListTable`), linha abre a importação (`?id=`).

- [ ] **Step 1: Write the failing tests** — `templateImportView.test.ts` (cada função, plural/singular, local); `TemplateImport.test.tsx` com msw: prévia com erro desabilita o botão e mostra `'Recorrentes · linha 3 · Cliente vê (Sim): Use Sim ou Não.'`; prévia ok mostra `'Importar 2 tarefas e 1 OS'` e a próxima data; confirmação 409 recarrega e mostra o toast; importada mostra os links para `/app/settings/recurring-templates/<id>/manage` e `/app/settings/os-models/<id>/edit`; `RecurringTemplates.test.tsx` e `OSModels.test.tsx`: botão "Importar planilha" leva a `/app/settings/template-import`.
- [ ] **Step 2: Run** `pnpm --filter web exec vitest run src/pages/app/settings/TemplateImport.test.tsx src/pages/app/settings/templateImportView.test.ts src/pages/app/settings/RecurringTemplates.test.tsx src/pages/app/settings/OSModels.test.tsx` → FAIL.
- [ ] **Step 3: Implement** reaproveitando `PageHeader`, `FilePicker`, `ListTable`, `StatusTag`, `downloadFile`/`DownloadError`, `mensagemDeErro` como em `ClientImport.tsx`.
- [ ] **Step 4: Run** `pnpm --filter web test` e `pnpm --filter web exec tsc --noEmit` → PASS.
- [ ] **Step 5: Commit** `feat(web): tela de importação de tarefas e OS`

---

### Task 9: Guia de ajuda, e2e e validação na tela

**Files:**
- Create: `apps/docs/src/content/docs/escritorio/importar-tarefas-e-os.md`, `apps/web/e2e/flows/template-import.spec.ts`
- Modify: `docs/TASKS.md` (o arquivo ainda não tem item desta importação: adicionar o item, já marcado como feito), `apps/web/e2e/global-setup.ts` se precisar de dado semeado. A navegação do guia é automática (`autogenerate: { directory: 'escritorio' }` em `apps/docs/astro.config.mjs`): só `sidebar.order: 7.6` no frontmatter (logo depois de `importar-clientes.md`, que é 7.5).

- [ ] **Step 1: Write the e2e** — admin baixa o modelo, preenche (exceljs no teste) 1 tarefa mensal com 1 vencimento estadual e 1 documento entregue + 1 OS, envia, vê a prévia com a próxima data, confirma, vê "Importada" no histórico e abre a tarefa criada pela lista; reenviar a mesma planilha mostra as duas linhas como "já existe".
- [ ] **Step 2: Run** `pnpm --filter web test:e2e -- template-import` (portas 3901/5901, sem a suíte da API rodando) → PASS. É o teste de aceitação do fluxo montado nas Tasks 6–8; se falhar, corrigir a causa no código, não o teste.
- [ ] **Step 3: Write the help guide** no padrão de `importar-clientes.md`: pré-requisitos (só Administrador, departamentos e tipos do robô antes), as 4 abas com as colunas, como fica a prévia, o que acontece ao reenviar, o que fica para depois (vincular clientes).
- [ ] **Step 4: Run** `pnpm --filter web test:e2e` (suíte inteira, sem a suíte da API rodando) → PASS; `pnpm --filter docs build` → sem erros.
- [ ] **Step 5: Validação local na tela** (regra do Max): subir API e web novas (matar as antigas pelo PID), importar uma planilha real de exemplo, conferir pela API e tirar screenshots da prévia (com erro e sem erro), da confirmação e do histórico em `.playwright-mcp/`.
- [ ] **Step 6: Commit** `docs: guia e e2e da importação de tarefas e OS` (inclui `docs/TASKS.md`).
