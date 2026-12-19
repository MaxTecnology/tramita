# Importação de clientes por planilha — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** O escritório baixa um modelo `.xlsx` gerado para ele, envia a planilha preenchida, confere a prévia e um worker cria os clientes (com contato do portal sem convite); depois dispara os convites em lote para quem nunca recebeu.

**Architecture:** Módulo novo `client-imports` na API (modelo, leitura isolada, validação pura, prévia persistida em `ClientImport` + `ClientImportRow`, fila BullMQ `client-import-queue`). `createClient` ganha um núcleo transacional reaproveitado pelo worker. Envio em lote de convites é uma fila própria no módulo `client-users`. Web ganha a página Clientes › Importar planilha e os estados de convite separados.

**Tech Stack:** Fastify 5, Prisma 6, BullMQ, Zod, exceljs (novo), node:worker_threads via `lib/isolated-worker.ts`; React 19 + TanStack Query + msw; Playwright.

**Spec:** `docs/superpowers/specs/2026-12-19-importacao-clientes-design.md`

## Global Constraints

- Código/identificadores/comentários em inglês; toda mensagem ao usuário em pt-BR.
- Zod em toda entrada (params, query, body); erros via `AppError(statusCode, message)`; Prisma só em services; toda query filtrada por `organizationId` do token.
- Papel: `ORG_ADMIN` e `ORG_MANAGER` em todas as rotas novas; mutações com `checkSubscription`.
- Upload: só `.xlsx` (via `readUpload` com `maxBytes: 5 * 1024 * 1024`), até **2.000 linhas** de dados e **60 colunas**.
- Zip (antes do exceljs): ≤ **200 entradas**; soma descomprimida ≤ **50 MB** e cada `xl/worksheets/*.xml` ≤ **20 MB** — conferido **descomprimindo de verdade** (`zlib.inflateRawSync` com `maxOutputLength` = orçamento restante), não só pelos tamanhos declarados, que o atacante controla; taxa ≤ **100:1** só para entradas acima de 1 MB descomprimido; recusar `xl/vbaProject.bin`, qualquer `xl/externalLinks/`, `xl/connections.xml`.
- Leitura isolada: `executarIsolado` com timeout **20 000 ms** e `resourceLimits: { maxOldGenerationSizeMb: 256 }`; estourou → 422 `"A planilha não pôde ser lida. Confira se é o modelo do Tramita salvo como .xlsx."`
- Célula com fórmula, erro (`#N/A`…) ou booleano vira erro da linha; nunca é avaliada. Hyperlink conta como texto (o Excel transforma e-mail digitado em link).
- Modelo: versão `TEMPLATE_VERSION = '1'`; abas `Clientes` (visível), `Instruções` (visível), `Listas` (hidden), `Meta` (veryHidden).
- Prévia confirmável por **24 h**; prévias `PREVIEW` apagadas após **7 dias**; linhas de importações `DONE`/`FAILED` apagadas após **90 dias** (totais ficam).
- Fila `client-import-queue`: `jobId = importId`, payload `{ importId, organizationId }`, `attempts: 3`, `backoff: { type: 'exponential', delay: 5000 }`.
- Fila `client-invites-queue`: `jobId = send-pending-<organizationId>` (**sem `:`** — o BullMQ recusa id com dois-pontos), `attempts: 3`, `backoff: { type: 'exponential', delay: 30_000 }`, `removeOnComplete: true`, `removeOnFail: true`; intervalo entre pessoas `INVITE_BATCH_INTERVAL_MS` (default `2000`).
- Rate limit por escritório, por hora: `POST /clients/import` 10; `GET /clients/import/template` 30; `GET /clients/import/:id/errors.xlsx` 30; `POST /clients/import/:id/confirm` 10; `POST /client-users/invites/send-pending` 3. Multiplicados por `RATE_LIMIT_IMPORT_FACTOR` (default `1`; `.env.example` documentado; `playwright.config.ts` usa `100`). A chave é do escritório só quando o token é de `ORG_ADMIN`/`ORG_MANAGER`; outro papel conta por pessoa (não gasta a cota do escritório).
- Logs só com ids e contagens — nunca e-mail, telefone, nome ou célula.
- Toda rota nova: entrada no catálogo `src/api-docs/client.ts` + `pnpm --filter api audit:routes && pnpm --filter api docs:api` **no mesmo commit** da rota.
- Migration só aditiva (2 tabelas + 2 enums). Nenhuma coluna nova em `Client`/`ClientUser`.
- Testes da API e e2e nunca em paralelo (mesmo banco de teste).

## Decisões do plano (rulings sobre o spec)

- **Leitura em memória dentro do worker isolado**, não streaming: o `WorkbookReader` em streaming do exceljs não garante o nome das abas antes das linhas. O "abortar durante a leitura" do spec é cumprido em duas camadas: (1) antes do exceljs, cada entrada do zip é descomprimida com `maxOutputLength` dentro do orçamento de 50 MB (20 MB por planilha) — tamanho mentido no diretório central não passa, e o pico de memória externa (Buffers, que o `resourceLimits` não limita) fica preso a esse orçamento; (2) o objeto do exceljs mora no heap, coberto por `maxOldGenerationSizeMb: 256` e pelo timeout de 20 s. Linhas/colunas contadas logo após o load, ainda dentro da thread.
- **Colunas casam pelo texto do cabeçalho**, não pela posição: coluna obrigatória ausente → 422 `"A planilha não segue o modelo: falta a coluna \"<nome>\"."` Colunas de departamento casam pelo `departmentId` gravado na aba `Meta` (linha `dept` com cabeçalho e id).
- **Estado do convite na lista de usuários do portal**: a API mantém `invitePending` e acrescenta `inviteSent: boolean` (existe linha `INVITE` em `password_links`). "Convite não enviado" = `invitePending && !inviteSent`; "Convite enviado" = `invitePending && inviteSent`.
- **Progresso por polling** (TanStack Query `refetchInterval: 2000` enquanto `QUEUED`/`RUNNING`), sem SSE.
- **Limite do plano com tipo próprio**: `assertClientSlot` passa a lançar `PlanLimitError extends AppError` (mesmo status e texto); o worker testa `instanceof`, nunca o texto.
- **Departamento apagado depois do download**: coluna cujo id da `Meta` não existe mais no escritório — vazia é ignorada; preenchida vira erro da linha `"O departamento <nome> não existe mais. Baixe o modelo de novo."`.
- **E2E não roda o worker**: cobre modelo → envio → prévia → confirmar (estado "Na fila"). O worker é coberto pelos testes de API chamando o processador direto.

## Review Focus

1. CNPJ/CPF/CEP digitado como número no Excel perde o zero à esquerda → o leitor completa com zeros (CNPJ 14, CPF 11, CEP 8) quando a célula é numérica. Teste na Task 5.
2. Linhas "fantasmas" (só formatação, sem valor) no fim da planilha → ignoradas, não contam para as 2.000 nem aparecem na prévia. Teste na Task 3.
3. Cabeçalho mexido (coluna apagada ou trocada de lugar) → 422 claro em vez de dados desalinhados; reordenar colunas funciona. Teste na Task 6.
4. Mesmo e-mail com caixa/espaços diferentes em linhas distintas → mesma pessoa. Teste na Task 5.
5. Responsável desativado entre a prévia e a confirmação → só aquela linha vira erro, as outras entram. Teste na Task 8.

---

### Task 1: Dependência, modelagem e migration

**Files:**
- Modify: `apps/api/package.json` (dependência `exceljs`, versão atual estável — conferir na doc antes)
- Modify: `apps/api/prisma/schema.prisma` (2 models, 2 enums, back-relations em `Organization`, `User`, `Client`)
- Create: `apps/api/prisma/migrations/<timestamp>_client_imports/migration.sql` (via `pnpm --filter api migrate:dev --name client_imports`)
- Modify: `apps/api/src/test/setup.ts` (limpar `clientImport` antes de `client`)
- Test: `apps/api/src/modules/client-imports/client-imports.model.test.ts`

**Interfaces:**
- Produces: models Prisma `ClientImport` (`@@map("client_imports")`) e `ClientImportRow` (`@@map("client_import_rows")`); enums `ClientImportStatus { PREVIEW QUEUED RUNNING DONE FAILED }` e `ClientImportRowStatus { READY SKIPPED ERROR CREATED }`.

Campos (spec › Modelagem):
- `ClientImport`: `id cuid`, `organizationId` (FK Cascade, `@@index([organizationId, createdAt])`), `createdById String?` (FK `User`, `onDelete: SetNull`), `fileName String`, `status ClientImportStatus @default(PREVIEW)`, `totalRows Int`, `readyRows Int`, `skippedRows Int`, `errorRows Int`, `createdCount Int @default(0)`, `headers Json` (cabeçalhos da planilha enviada, na ordem, para o `errors.xlsx`), `createdAt`, `startedAt DateTime?`, `finishedAt DateTime?`.
- `ClientImportRow`: `id cuid`, `importId` (FK Cascade), `rowNumber Int`, `status ClientImportRowStatus`, `data Json?`, `original Json`, `problems Json`, `clientId String?` (FK `Client`, `onDelete: SetNull`, `@@index([clientId])`), `@@unique([importId, rowNumber])`, `@@index([importId, status])`.
- Back-relations: `Organization.clientImports ClientImport[]`, `User.clientImports ClientImport[]`, `Client.importRows ClientImportRow[]` (a Task 10 filtra por `client.importRows`).

- [ ] **Step 1: Teste do modelo**

```ts
describe('client import tables', () => {
  it('refuses two rows with the same number in one import', async () => {
    // create org + import, create row 2 twice → rejects with P2002
  })
  it('deleting the import deletes its rows', async () => {
    // delete import → clientImportRow.count({ where: { importId } }) === 0
  })
  it('deleting a client keeps the row with clientId null', async () => {
    // row.clientId = client.id; hard delete client → row.clientId === null
  })
})
```

- [ ] **Step 2:** `pnpm --filter api exec vitest run src/modules/client-imports/client-imports.model.test.ts` → FAIL (`clientImport` não existe no client Prisma).
- [ ] **Step 3:** Instalar `exceljs` (`pnpm --filter api add exceljs`), escrever os models sem rodar `prisma format` (ele reformata models alheios), gerar a migration com `migrate:dev --name client_imports`, conferir que o SQL só tem `CREATE TYPE`/`CREATE TABLE`/`CREATE INDEX`/`ADD CONSTRAINT`. Aplicar no banco de teste: `DATABASE_URL=$DATABASE_URL_TEST pnpm --filter api exec prisma migrate deploy`. Em `setup.ts`, `prisma.clientImport.deleteMany()` antes de `prisma.client.deleteMany()`.
- [ ] **Step 4:** Rodar o teste → PASS; `pnpm --filter api exec tsc --noEmit` limpo.
- [ ] **Step 5:** Acionar `db-migration-checker` na migration; corrigir o que vier.
- [ ] **Step 6: Commit** — `feat(api): tabelas de importação de clientes`

---

### Task 2: Guarda do zip (antes do parser)

**Files:**
- Create: `apps/api/src/modules/client-imports/xlsx-guard.ts`
- Test: `apps/api/src/modules/client-imports/xlsx-guard.test.ts` (com helper local `buildZip(entries: { name: string; data: Buffer; declaredSize?: number }[]): Buffer` que escreve zip "stored" com cabeçalho local, diretório central e EOCD)

**Interfaces:**
- Produces: `inspectXlsxZip(buffer: Buffer): void` — percorre EOCD + diretório central (nomes proibidos, nº de entradas, Zip64, taxa declarada) **e** descomprime cada entrada a partir do cabeçalho local (`method 0` copia, `method 8` `zlib.inflateRawSync(data, { maxOutputLength: restante + 1 })`, outro método → recusa), somando os bytes reais; estourou 50 MB no total ou 20 MB numa `xl/worksheets/*.xml`, ou o real difere do declarado → `AppError(422, ...)`. Roda **dentro** do worker isolado (Task 3), antes do `load`, para não ocupar o event loop da API.
- Produces: constantes `ZIP_MAX_UNCOMPRESSED_BYTES = 50 * 1024 * 1024`, `ZIP_MAX_SHEET_BYTES = 20 * 1024 * 1024`, `ZIP_MAX_ENTRIES = 200`, `ZIP_MAX_RATIO = 100`, `ZIP_RATIO_MIN_BYTES = 1024 * 1024`.
- Erros de usuário saem como `UserFacingSheetError extends Error` (mensagem pt-BR), para a Task 3 distinguir de falha de leitura.

Mensagens (lançadas como `UserFacingSheetError`): arquivo grande demais/estranho → `"A planilha é grande demais ou está corrompida. Envie o modelo do Tramita com até 2.000 linhas."`; macro/vínculo → `"A planilha tem macros ou vínculos externos. Salve como .xlsx comum (sem macros) e envie de novo."`

- [ ] **Step 1: Testes**

```ts
it('accepts the workbook exceljs writes')                 // new ExcelJS.Workbook → writeBuffer → no throw
it('refuses declared uncompressed total above 50 MB')     // declaredSize 51 MB → 422 "grande demais"
it('refuses more than 200 entries')                       // 201 tiny entries → 422
it('refuses an entry above 1 MB whose ratio is above 100:1')
it('refuses a central directory that lies: declares 1 KB, inflates to 60 MB')   // deflate of 60 MB of zeros, declared small → refused, never above budget
it('refuses a worksheet XML above 20 MB even when the total is under 50 MB')    // e.g. 1.5 M empty <row/> elements
it('refuses macros, external links and data connections') // each of the 3 names → 422 "macros ou vínculos"
it('refuses a buffer without end-of-central-directory')   // random bytes after PK\x03\x04 → 422 "corrompida"
```

- [ ] **Step 2:** Rodar → FAIL (módulo não existe).
- [ ] **Step 3:** Implementar: localizar o EOCD (assinatura `0x06054b50`) nos últimos 65 557 bytes; percorrer as entradas do diretório central (`0x02014b50`) lendo nome, método, tamanhos e offset do cabeçalho local; Zip64 (`0xFFFFFFFF`) → recusar como "grande demais"; para cada entrada, ler os dados a partir do cabeçalho local (`0x04034b50`, pular nome + extra) e inflar com `maxOutputLength` = orçamento restante + 1 (estouro = recusa); comparar com o declarado.
- [ ] **Step 4:** Rodar → PASS.
- [ ] **Step 5: Commit** — `feat(api): guarda contra zip bomb na planilha de importação`

---

### Task 3: Leitura isolada da planilha

**Files:**
- Create: `apps/api/src/modules/client-imports/read-sheet.ts`
- Create: `apps/api/src/modules/client-imports/read-sheet-worker.ts`
- Create: `apps/api/src/modules/client-imports/client-imports.types.ts`
- Test: `apps/api/src/modules/client-imports/read-sheet.test.ts`

**Interfaces:**
- Consumes: `inspectXlsxZip` (Task 2), `executarIsolado` (`@/lib/isolated-worker`).
- Produces (`client-imports.types.ts`):

```ts
export interface SheetMeta { organizationId: string; version: string; departmentColumns: { header: string; departmentId: string }[] }
export interface RawRow { rowNumber: number; cells: Record<string, string>; invalidColumns: string[] } // header → text; columns with formula/error
export interface RawSheet { meta: SheetMeta | null; headers: string[]; rows: RawRow[] }
```

- Produces: `readImportSheet(buffer: Buffer, opts?: { timeoutMs?: number }): Promise<RawSheet>` — `executarIsolado` com o mesmo padrão de caminho `.ts`/`.js` de `document-reader/engine/extrair-texto.ts`, timeout `20_000`, `resourceLimits: { maxOldGenerationSizeMb: 256 }`. O worker roda `inspectXlsxZip` e depois `workbook.xlsx.load`.
- Contrato de erro: o worker devolve `{ ok: false, erro: JSON.stringify({ userFacing: true, message }) }` para `UserFacingSheetError` (zip, limites, aba ausente) e `{ ok: false, erro: <qualquer outra coisa> }` no resto. `readImportSheet` faz `JSON.parse` protegido: `userFacing` → `AppError(422, message)`; timeout, morte da thread, OOM ou erro sem o marcador → `AppError(422, <mensagem de leitura das Global Constraints>)`.
- Produces: `cellText(value: ExcelJS.CellValue, numericPad?: number): string | { invalid: true }` exportada do worker para teste unitário.

Regras de leitura (dentro do worker):
- aba `Clientes` obrigatória (ausente → 422 `"A planilha não segue o modelo: falta a aba \"Clientes\"."`); cabeçalho na linha 1, texto `trim`;
- aba `Meta` ausente → `meta: null`; formato da `Meta`: `A1='organizationId' B1=<id>`, `A2='version' B2='1'`, a partir de `A3`: `A='dept' B=<cabeçalho> C=<departmentId>`;
- linha com todas as células vazias é ignorada (não conta);
- mais de 2.000 linhas de dados → `"A planilha tem mais de 2.000 clientes. Divida em arquivos menores."`; mais de 60 colunas → `"A planilha tem colunas demais. Use o modelo do Tramita."`;
- `cellText`: string → `trim`; number → inteiro sem notação científica (`BigInt` quando `Number.isSafeInteger`; senão `toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 20 })`), com `padStart(numericPad, '0')` quando informado; Date → `dd/mm/aaaa`; richText → concatenação dos `text`; hyperlink → `text`; formula/shared formula/error/boolean → `{ invalid: true }`;
- `numericPad` por cabeçalho: `CNPJ / CPF` → 14 quando a célula tiver 12–14 dígitos, 11 quando ≤ 11; `CEP` → 8.

- [ ] **Step 1: Testes** (planilhas montadas com exceljs no próprio teste)

```ts
it('reads headers and text cells, ignoring rows with no value at all')     // row 3 only styled → rows.length === 1
it('keeps big numbers whole: 12345678901234 → "12345678901234"')
it('pads numeric CNPJ and CEP: 1234567000189 → "01234567000189", 1310100 → "01310100"')
it('marks formula and error cells as invalid columns, never evaluating')    // { formula: '1+1' } → invalidColumns ['Código']
it('turns rich text into plain text')
it('reads the Meta sheet: org, version and department columns')
it('meta is null when the Meta sheet is missing')
it('refuses more than 2000 data rows with the pt-BR message')
it('refuses a workbook without the Clientes sheet')
it('a worker timeout becomes 422 with the reading message')                // readImportSheet(buf, { timeoutMs: 1 })
it('a limit error from inside the worker keeps its own message')             // 2001 rows → "mais de 2.000 clientes"
it('a boolean cell is an invalid column')
```

- [ ] **Step 2:** Rodar → FAIL.
- [ ] **Step 3:** Implementar worker (`inspectXlsxZip` → `workbook.xlsx.load(buffer)` dentro da thread, devolve `ResultadoWorker<RawSheet>`) e `readImportSheet`.
- [ ] **Step 4:** Rodar → PASS. Conferir `pnpm --filter api build` e que `dist/modules/client-imports/read-sheet-worker.js` existe (o worker precisa ir no build).
- [ ] **Step 5: Commit** — `feat(api): leitura isolada da planilha de importação`

---

### Task 4: Modelo do escritório + rate limit por escritório

**Files:**
- Create: `apps/api/src/modules/client-imports/template.ts`
- Create: `apps/api/src/modules/client-imports/client-imports.service.ts`
- Create: `apps/api/src/modules/client-imports/client-imports.schema.ts`
- Create: `apps/api/src/modules/client-imports/client-imports.routes.ts`
- Modify: `apps/api/src/plugins/rate-limit.ts` (exportar `organizationRateLimit`)
- Modify: `apps/api/src/server.ts` (registrar `clientImportsRoutes` com prefixo `/clients/import`)
- Modify: `apps/api/src/api-docs/client.ts`; regenerar `docs/api-inventory.md`, `docs/api/openapi.json`, `docs/api/llms.md`
- Test: `apps/api/src/modules/client-imports/template.test.ts`, `apps/api/src/plugins/rate-limit.test.ts`

**Interfaces:**
- Produces: `TEMPLATE_VERSION = '1'`; `BASE_COLUMNS` (ordem exata do spec, com `*` só no texto da aba Instruções, não no cabeçalho):
  `Código`, `Nome / Razão social`, `Tipo (PF/PJ)`, `CNPJ / CPF`, `Inscrição estadual`, `CEI`, `CAEPF`, `CEP`, `Logradouro`, `Número`, `Complemento`, `Bairro`, `Cidade`, `UF`, `Telefone`, `WhatsApp`, `Observações`, depois `<Departamento>: responsável` (um por departamento, ordem alfabética), depois `Contato do portal: nome`, `Contato do portal: e-mail`, `Contato do portal: telefone`.
- Produces: `interface TemplateDepartment { id: string; name: string; responsibles: { name: string; email: string }[] }` e `buildTemplate(organizationId: string, departments: TemplateDepartment[]): Promise<Buffer>`.
- Produces: `responsibleLabel(name: string, email: string): string` → `` `${name} (${email})` `` e `emailFromResponsibleLabel(label: string): string | null` (texto entre os últimos parênteses, `toLowerCase().trim()`).
- Produces (service): `loadTemplateDepartments(organizationId: string): Promise<TemplateDepartment[]>` — responsáveis possíveis = usuários **ativos** do escritório com papel `ORG_ADMIN`, ou `ORG_MANAGER`/`ORG_MEMBER` membros do departamento (mesma regra de `assertResponsiblesValid`); departamentos sem ninguém ficam de fora. `getTemplate(organizationId: string): Promise<Buffer>` — sem nenhum departamento com responsável → `AppError(409, 'Cadastre ao menos um departamento com alguém da equipe antes de baixar o modelo (Configurações › Departamentos e Usuários).')`.
- Produces: `organizationRateLimit(max: number, timeWindow: string, tag: string)` → objeto para `config.rateLimit` (override por rota do `@fastify/rate-limit` 10.3, que roda em `onRequest`, antes do `verifyJWT`) com `max: max * RATE_LIMIT_IMPORT_FACTOR` e `keyGenerator` lendo o access token (mesma decodificação de `signedInUser`): `ORG_ADMIN`/`ORG_MANAGER` → `` `org:${organizationId}:${tag}` ``; outro papel com token válido → `` `user:${sub}:${tag}` ``; sem token válido → `` `ip:${request.ip}:${tag}` ``. `RATE_LIMIT_IMPORT_FACTOR` validado como inteiro > 0 (mesmo padrão de `budget()`).
- Route: `GET /clients/import/template` → `Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`, `Content-Disposition: attachment; filename="modelo-importacao-clientes.xlsx"`, rate limit 30/hora tag `import-template`.

Conteúdo do arquivo:
- `Clientes`: cabeçalho em negrito, congelado; colunas `CNPJ / CPF`, `CEP`, `Código`, telefones com `numFmt: '@'` **na coluna** (`worksheet.getColumn(n).numFmt`), não por célula; validação de lista em `Tipo (PF/PJ)` (`"PF,PJ"`), `UF` (27 UFs de `@/lib/uf`), e em cada coluna de departamento referenciando `Listas!$<col>$2:$<col>$<n>` — **por intervalo** (`worksheet.dataValidations.model['C2:C2001'] = {...}`; conferir na versão instalada do exceljs que o intervalo é gravado como um único `<dataValidation sqref>`), nunca célula a célula (o XML incharia e bateria na guarda de taxa).
- `Listas` (`state: 'hidden'`): uma coluna por departamento com `responsibleLabel` de cada responsável.
- `Meta` (`state: 'veryHidden'`): formato da Task 3.
- `Instruções`: uma linha por coluna (nome, obrigatória sim/não, o que pôr) + os avisos "Endereço (CEP, logradouro, número, bairro) é obrigatório para PJ." e "O convite do portal não é enviado na importação: você dispara depois, em Usuários do portal."

- [ ] **Step 1: Testes**

```ts
// template.test.ts (via app.inject + exceljs load do corpo)
it('409 with guidance when no department has someone of the team')
it('Clientes headers in the exact order, one responsible column per department')
it('Listas holds "Nome (e-mail)" of active admins and of department members only')   // inactive user, member of other dept: absent
it('Meta carries organizationId, version 1 and the department id of each column')
it('department columns, Tipo and UF have list validation')
it('ORG_MEMBER gets 403')
it('the generated template passes inspectXlsxZip, empty and filled with 2000 rows')
it('responsibleLabel / emailFromResponsibleLabel round-trip, last parentheses win') // "Ana (TI) (ana@x.com)" → "ana@x.com"
// rate-limit.test.ts
it('organizationRateLimit keys admin/manager tokens by organization, other roles by person, no token by ip')
it('organizationRateLimit multiplies max by RATE_LIMIT_IMPORT_FACTOR')
// no vitest o Redis do rate limit não conecta (skipOnError): testar a função, não o bloqueio
```

- [ ] **Step 2:** Rodar → FAIL.
- [ ] **Step 3:** Implementar; registrar rota; `RATE_LIMIT_IMPORT_FACTOR` no `.env.example` (comentário pt-BR) e `RATE_LIMIT_IMPORT_FACTOR: '100'` no `env` do `webServer` da API em `apps/web/playwright.config.ts`; entrada no catálogo `'GET /clients/import/template': { summary: 'Baixar modelo de importação de clientes', description: 'Planilha .xlsx gerada para o escritório, com listas de departamentos/responsáveis. 409 sem departamento com alguém da equipe.' }`; rodar `pnpm --filter api audit:routes && pnpm --filter api docs:api`.
- [ ] **Step 4:** Rodar os testes + `src/plugins/openapi.test.ts` → PASS.
- [ ] **Step 5: Commit** — `feat(api): modelo de importação de clientes por escritório`

---

### Task 5: Validação das linhas (pura)

**Files:**
- Create: `apps/api/src/modules/client-imports/validate-rows.ts`
- Modify: `apps/api/src/modules/client-imports/client-imports.types.ts`
- Modify: `apps/api/src/modules/municipalities/municipalities.service.ts` (exportar `normalizeName`)
- Test: `apps/api/src/modules/client-imports/validate-rows.test.ts`

**Interfaces:**
- Consumes: `RawSheet`, `RawRow` (Task 3); `companyFieldsSchema` (`@/modules/clients/clients.schema`); `emailFromResponsibleLabel` (Task 4); `normalizeName`.
- Produces (types):

```ts
export type RowStatus = 'READY' | 'SKIPPED' | 'ERROR'
export interface RowProblem { column: string | null; message: string; level: 'error' | 'warning' }
export interface ImportClientData {
  company: CompanyFields                                      // de clients.schema (já traz ibgeCityCode)
  departments: { departmentId: string; responsibleUserId: string }[]
  contact: { name: string; email: string; phone: string | null }
}
export interface PreviewRow { rowNumber: number; status: RowStatus; data: ImportClientData | null; original: Record<string, string>; problems: RowProblem[] }
export interface ValidationContext {
  organizationId: string
  departments: { id: string; name: string; responsibles: Map<string, string> }[] // TODOS os departamentos do escritório; responsibles: email → userId de quem pode ser responsável agora (pode ser vazio)
  municipalities: Map<string, { ibgeCode: number; name: string; key: string }[]> // uf → cidades (key = normalizeName)
  activeClientKeys: { codigos: Set<string>; cnpjs: Set<string>; cpfs: Set<string> }
  portalUsers: Map<string, { id: string; name: string; isActive: boolean }>       // email (lower) → pessoa
  staffEmails: Set<string>                                                        // equipe DESTE escritório
}
```

- Produces: `assertHeaders(sheet: RawSheet, organizationId: string): void` — `meta` nulo ou de outra org → `AppError(422, 'Esta planilha não é o modelo deste escritório. Baixe o modelo de novo em "Baixar modelo".')`; versão ≠ `'1'` → 422 `'Modelo desatualizado. Baixe o modelo de novo.'`; coluna base ausente → 422 da seção Decisões.
- Produces: `validateRows(sheet: RawSheet, ctx: ValidationContext): PreviewRow[]`.

Regras (spec › passo 2), mensagens fixas:
- campo obrigatório vazio → `"Preencha <coluna>"`; `Tipo` fora de PF/PJ → `"Tipo deve ser PF ou PJ"`; UF inválida → `"UF inválida"`;
- empresa validada com `companyFieldsSchema.safeParse` (cada issue vira problema na coluna do campo; `path ['endereco']` → coluna `CEP`);
- cidade: busca por `normalizeName` dentro da UF; não achou → `"Cidade não encontrada em <UF>"` + `"Parecidas: A, B, C"` (até 3, distância de Levenshtein ≤ 3 entre chaves normalizadas, menor primeiro) quando houver;
- departamento: célula vazia = não atende; id da `Meta` que não existe mais em `ctx.departments` e célula preenchida → `"O departamento <cabeçalho> não existe mais. Baixe o modelo de novo."`; preenchida com label cujo e-mail não está em `responsibles` → `"<Nome> não pode ser responsável por <Departamento>"`; nenhum departamento preenchido → `"Informe o responsável de ao menos um departamento"`;
- contato: e-mail `trim().toLowerCase()`; inválido → `"E-mail inválido"`; em `staffEmails` → `"Este e-mail é de alguém da equipe; o portal é para o cliente"`; em `portalUsers` inativo → `"Este contato do portal está desativado. Reative-o antes de importar."`; em `portalUsers` ativo → warning `"Contato já existe no portal: vai ganhar acesso a este cliente"`; mesmo e-mail em várias linhas com nome diferente → warning na 2ª+ `"Mesmo e-mail com outro nome na linha <n>; vale o nome da linha <n>"`;
- duplicado com cliente ativo (código, CNPJ ou CPF normalizados) → `SKIPPED` com warning `"Já existe um cliente com este <código|CNPJ|CPF>; linha ignorada"`;
- duplicado dentro da planilha (código, CNPJ ou CPF) → erro em **todas** as linhas envolvidas `"<Código|CNPJ|CPF> repetido nas linhas <a>, <b>"`;
- coluna em `invalidColumns` → `"<coluna>: fórmulas não são aceitas; digite o valor"`;
- `READY` só sem nenhum problema `level: 'error'`.

- [ ] **Step 1: Testes** (contexto montado à mão; nenhum acesso a banco)

```ts
it('a complete PJ row is READY with normalized data and the department ids')
it('PJ without address is an error on CEP; PF without address is READY')
it('city matched ignoring accents and case; unknown city suggests up to 3 similar')
it('responsible not allowed in the department is an error naming both')
it('no department filled is an error')
it('a department deleted after the download: empty column ignored, filled cell is an error')
it('existing active client by code, CNPJ or CPF is SKIPPED, not error')
it('code repeated inside the sheet marks every involved row')
it('same e-mail with different case/spaces in two rows is the same person, name divergence warns') // Review Focus 4
it('team e-mail is an error; inactive portal contact is an error; active one warns')
it('numeric CNPJ that lost the leading zero validates after padding')       // Review Focus 1 (cells come padded from Task 3)
it('formula column is an error on that column')
it('assertHeaders: other org, old version and missing column → 422 messages')
```

- [ ] **Step 2:** Rodar → FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Rodar → PASS.
- [ ] **Step 5: Commit** — `feat(api): validação das linhas da importação de clientes`

---

### Task 6: Prévia — enviar, consultar, histórico

**Files:**
- Modify: `client-imports.service.ts`, `client-imports.schema.ts`, `client-imports.routes.ts`, `apps/api/src/api-docs/client.ts` (+ regenerar docs)
- Test: `apps/api/src/modules/client-imports/client-imports.preview.test.ts`

**Interfaces:**
- Consumes: `readImportSheet` (T3), `assertHeaders`/`validateRows` (T5), `loadTemplateDepartments` (T4).
- Produces: `buildValidationContext(organizationId: string, ufs: string[]): Promise<ValidationContext>`.
- Produces: `createPreview(organizationId: string, userId: string, fileName: string, buffer: Buffer): Promise<ImportView>`; `getImport(id: string, organizationId: string): Promise<ImportView>`; `listImports(organizationId: string): Promise<ImportSummary[]>`.

```ts
export interface ImportView {
  id: string; fileName: string; status: ClientImportStatus; createdAt: string; startedAt: string | null; finishedAt: string | null
  totals: { total: number; ready: number; skipped: number; error: number; created: number }
  freeSlots: number          // vagas livres agora
  canConfirm: boolean        // PREVIEW, < 24 h, ready > 0, ready <= freeSlots
  blockReason: string | null // "O plano permite mais N clientes; a planilha tem M prontos. Nada será importado." | "Prévia vencida: envie a planilha de novo." | "Nenhuma linha pronta para importar."
  problems: { rowNumber: number; column: string | null; message: string; level: 'error' | 'warning' }[] // ordenado por linha
}
export interface ImportSummary { id: string; fileName: string; status: ClientImportStatus; createdAt: string; createdByName: string | null; totals: ImportView['totals'] }
```

- Routes: `POST /clients/import` (multipart, `readUpload(request, { maxBytes: 5 MB })` + mimetype xlsx obrigatório, senão 422 `"Envie o modelo em .xlsx"`; `checkSubscription`; rate limit 10/hora tag `import-upload`; 201 `ImportView`), `GET /clients/import` (lista, 50 mais recentes), `GET /clients/import/:id` (404 `"Importação não encontrada"` para outra org). Registrar `@fastify/multipart` no plugin com `limits: { fileSize: 5 * 1024 * 1024 }`. `:id` validado por Zod (`cuid`).
- Persistência: uma `ClientImport` + `createMany` das `ClientImportRow` na mesma transação; `headers` = cabeçalhos da planilha enviada.

- [ ] **Step 1: Testes** (planilha gerada a partir do modelo real da Task 4 e preenchida com exceljs no teste)

```ts
it('uploading a filled template stores the preview and answers totals and problems')
it('a template from another office is refused with 422')
it('reordering columns still works; deleting a required column → 422 naming it')   // Review Focus 3
it('more ready rows than free slots: canConfirm false with the plan message')
it('a .pdf renamed to .xlsx is refused by content (422)')
it('another office cannot read the import (404)')
it('the history lists the office imports, newest first, with who sent')
```

- [ ] **Step 2:** Rodar → FAIL.
- [ ] **Step 3:** Implementar + catálogo (`'POST /clients/import'` com `upload: { file: 'Modelo .xlsx do Tramita, até 5 MB e 2.000 linhas' }`, `'GET /clients/import'`, `'GET /clients/import/:id'`) + regenerar docs.
- [ ] **Step 4:** Rodar + `openapi.test.ts` → PASS.
- [ ] **Step 5: Commit** — `feat(api): prévia da importação de clientes`

---

### Task 7: Núcleo transacional do cadastro de cliente

**Files:**
- Modify: `apps/api/src/modules/clients/clients.service.ts`
- Test: `apps/api/src/modules/clients/clients.service.test.ts` (acrescentar)

**Interfaces:**
- Produces: `createClientInTx(tx: Prisma.TransactionClient, organizationId: string, data: ClientBody, cidade: string, invitees: string[]): Promise<string>` (retorna o `clientId`) — o corpo atual da transação de `createClient` (slot, nomes, responsáveis, cobertura, create, departamentos, contatos). `createClient` passa a chamá-lo e continua chamando `inviteAll(invitees)` depois do commit.
- Produces: `export function clientDuplicateMessage(err: unknown): string | null` (o `duplicateMessage` atual, exportado) e `export async function resolveClientCity` (já existe, exportar).
- Produces (`client-coverage.ts`): `export class PlanLimitError extends AppError` (status 422, mesma mensagem `Limite de clientes atingido (máximo: N)`), lançada por `assertClientSlot`.
- Modify: `apps/api/src/modules/clients/client-coverage.ts`.

- [ ] **Step 1: Teste**

```ts
it('createClientInTx creates the client and the contact without inviting; the caller decides')
// prisma.$transaction(tx => createClientInTx(tx, org, body, 'Aracaju', invitees))
// → client exists, contact passwordSetAt null, passwordLink.count === 0, invitees === [contactId]
it('a full plan throws PlanLimitError (still a 422 AppError with the same message)')
```

- [ ] **Step 2:** Rodar → FAIL (não exportado).
- [ ] **Step 3:** Extrair sem mudar comportamento.
- [ ] **Step 4:** `pnpm --filter api exec vitest run src/modules/clients` → tudo PASS (os testes antigos provam que nada mudou).
- [ ] **Step 5: Commit** — `refactor(api): núcleo transacional do cadastro de cliente`

---

### Task 8: Confirmar e gravar (fila + worker)

**Files:**
- Create: `apps/api/src/modules/client-imports/client-import.queue.ts`
- Modify: `client-imports.service.ts`, `client-imports.routes.ts`, `apps/api/src/worker.ts`, `apps/api/src/api-docs/client.ts` (+ regenerar docs)
- Test: `apps/api/src/modules/client-imports/client-imports.worker.test.ts`

**Interfaces:**
- Consumes: `createClientInTx`, `clientDuplicateMessage`, `resolveClientCity` (T7); `ImportClientData` (T5).
- Produces: `confirmImport(id: string, organizationId: string): Promise<ImportView>` — reconfere as vagas (sem vaga → 422 com a mensagem do plano); `updateMany({ where: { id, organizationId, status: 'PREVIEW', createdAt: { gt: now - 24h } }, data: { status: 'QUEUED' } })`; `count === 0` → 409 `"Esta importação já foi confirmada ou a prévia venceu."`; então `enqueueClientImport` em `try`: falhou → `updateMany({ id, status: 'QUEUED' } → 'PREVIEW')`, log `error` com o id e `AppError(503, 'Não foi possível pôr a importação na fila agora. Tente confirmar de novo em instantes.')`.
- Produces (`client-import.queue.ts`): `clientImportQueue`, `CLIENT_IMPORT_JOB_OPTIONS`, `enqueueClientImport(job: { importId: string; organizationId: string }): Promise<void>`, `processClientImport(job: { importId: string; organizationId: string }): Promise<void>`, `markImportFailed(importId: string): Promise<void>`, `startClientImportWorker()`.
- Route: `POST /clients/import/:id/confirm` (`checkSubscription`, rate limit 10/hora tag `import-confirm`) → `ImportView`.

`processClientImport`:
1. carrega a importação por `{ id: importId, organizationId }`; não achou → retorna sem gravar (log `warn` com ids); status fora de `QUEUED`/`RUNNING` → retorna sem gravar;
2. `status: 'RUNNING'`, `startedAt` (só se nulo);
3. para cada linha `READY` por `rowNumber`: procurar `clientUser` por `{ organizationId, email }` — ativo → `{ existingId, departmentIds }`, inativo → linha `ERROR` `"Este contato do portal está desativado. Reative-o antes de importar."`, ausente → `{ name, email, phone, departmentIds }` (sem `password`); `departmentIds` = todos os departamentos da linha; `resolveClientCity`; `prisma.$transaction(tx => { const clientId = await createClientInTx(tx, …, []); await tx.clientImportRow.update({ where: { id }, data: { status: 'CREATED', clientId } }) })`;
4. `err instanceof PlanLimitError` → essa linha e **todas** as `READY` restantes viram `ERROR` `"Limite do plano atingido: este cliente não foi importado."`, para o laço;
5. outro `AppError` ou `clientDuplicateMessage(err)` → linha `ERROR` com a mensagem; erro inesperado → relança (o BullMQ tenta de novo; as linhas `CREATED` são puladas);
6. a cada 25 linhas e no fim: recontar totais pelas linhas (`groupBy status`) e gravar `createdCount`/`errorRows`; fim → `DONE`, `finishedAt`. Nunca chama `inviteAll` nem `enqueueNotification`.

`startClientImportWorker`: `on('failed')` no último attempt → `markImportFailed` (status `FAILED`, `finishedAt`, totais recontados), log `error` com `importId`.

- [ ] **Step 1: Testes** (chamam `processClientImport` direto; prévia criada pela Task 6)

```ts
it('confirm moves to QUEUED once; a second confirm is 409 and adds no second job')
it('the queue failing on confirm → 503 and the import is back to PREVIEW, confirmable again') // spy enqueue to reject
it('a job for an import still in PREVIEW writes nothing')
it('a preview older than 24h cannot be confirmed (409)')
it('no free slot at confirm time → 422 and stays PREVIEW')
it('creates every READY row, contacts without invite: passwordSetAt null and no password link')
it('same e-mail in two rows → one portal user with access to both clients')
it('an existing active portal user is reused, not duplicated')
it('running twice creates nothing twice (rows CREATED are skipped)')
it('a client created by hand with the same code after the preview → that row ERROR, the rest CREATED')
it('responsible deactivated after the preview → only that row ERROR')                       // Review Focus 5
it('the plan runs out mid-job → remaining rows ERROR with the plan message, status DONE')
it('a job whose organizationId is not the import owner writes nothing')
it('markImportFailed sets FAILED and keeps the created rows')
```

- [ ] **Step 2:** Rodar → FAIL.
- [ ] **Step 3:** Implementar; registrar `startClientImportWorker()` em `worker.ts` (incluir `'client-import'` no log `workers`); catálogo `'POST /clients/import/:id/confirm': { summary: 'Confirmar importação', description: 'Põe a prévia na fila; o worker cria os clientes. 409 se já confirmada ou vencida (24 h); 422 se o plano não comporta.' }`; regenerar docs.
- [ ] **Step 4:** Rodar → PASS.
- [ ] **Step 5: Commit** — `feat(api): worker da importação de clientes`

---

### Task 9: Arquivo das linhas com erro

**Files:**
- Create: `apps/api/src/modules/client-imports/errors-file.ts`
- Modify: `client-imports.service.ts`, `client-imports.routes.ts`, `api-docs/client.ts` (+ regenerar docs)
- Test: `apps/api/src/modules/client-imports/errors-file.test.ts`

**Interfaces:**
- Produces: `safeCellText(value: string): string` — prefixa `'` quando começa com `=`, `+`, `-`, `@`, `\t` ou `\r`.
- Produces: `buildErrorsWorkbook(headers: string[], rows: { original: Record<string, string>; messages: string[] }[]): Promise<Buffer>` — aba `Clientes` com `headers` + coluna final `Erro` (mensagens unidas por `"; "`), toda célula gravada como string (`cell.value = safeCellText(v)`, `numFmt '@'`).
- Produces: `getErrorsFile(id: string, organizationId: string): Promise<Buffer>` — linhas `ERROR` da importação (prévia ou concluída), ordem de `rowNumber`; nenhuma → 404 `"Não há linhas com erro nesta importação"`.
- Route: `GET /clients/import/:id/errors.xlsx`, rate limit 30/hora tag `import-errors`, `Content-Disposition: attachment; filename="linhas-com-erro.xlsx"`.

- [ ] **Step 1: Testes**

```ts
it.each(['=1+1', '+5', '-2', '@SUM(A1)', '\tx', '\rx'])('safeCellText escapes %j', …) // → starts with "'"
it('plain text passes untouched')
it('the file has the original headers + Erro, only error rows, every cell a string, no formula')
it('another office gets 404; an import without errors gets 404 with the message')
```

- [ ] **Step 2:** Rodar → FAIL. **Step 3:** Implementar + catálogo + regenerar docs. **Step 4:** PASS.
- [ ] **Step 5: Commit** — `feat(api): planilha das linhas com erro da importação`

---

### Task 10: Convites em lote para quem nunca recebeu

**Files:**
- Create: `apps/api/src/modules/client-users/pending-invites.ts`
- Create: `apps/api/src/modules/client-users/pending-invites.queue.ts`
- Modify: `client-users.service.ts` (`inviteSent` no `present`), `client-users.routes.ts`, `client-users.schema.ts`, `worker.ts`, `apps/api/src/api-docs/access.ts` (é onde ficam as rotas `/client-users`) (+ regenerar docs)
- Test: `apps/api/src/modules/client-users/pending-invites.test.ts`

**Interfaces:**
- Produces: `neverInvitedWhere(organizationId: string, importId?: string): Prisma.ClientUserWhereInput` — `{ organizationId, isActive: true, passwordSetAt: null, passwordLinks: { none: { kind: 'INVITE' } }, accesses: { some: { client: { isActive: true, ...(importId && { importRows: { some: { importId } } }) } } } }` (`passwordLinks` e `accesses` já existem em `ClientUser`; `importRows` vem da Task 1).
- Produces: `countNeverInvited(organizationId: string, importId?: string): Promise<number>`; `requestPendingInvites(organizationId: string, importId?: string): Promise<{ queued: number }>` — conta; 0 → `{ queued: 0 }` sem job; job já existente com o `jobId` `send-pending-<organizationId>` (`getJob` em estado ativo/esperando/atrasado) → 409 `"Os convites já estão sendo enviados. Aguarde terminar."`.
- Produces: `processPendingInvites(job: { organizationId: string; importId?: string }): Promise<number>` — busca ids com `neverInvitedWhere`, para cada um `sendInvite({ clientUserId })` e espera `INVITE_BATCH_INTERVAL_MS` entre pessoas; idempotente porque `sendInvite` grava o link `INVITE` (quem já recebeu sai da busca).
- Schema: `sendPendingInvitesSchema = z.object({ importId: z.string().cuid().optional() })`.
- Route: `POST /client-users/invites/send-pending` (`checkSubscription`, rate limit 3/hora tag `invites-send-pending`) → `{ queued: number }`. Registrar **antes** de `/:id`.
- `present()` passa a devolver `inviteSent: boolean` (incluir `_count: { select: { passwordLinks: { where: { kind: 'INVITE' } } } }` no `SELECT`) e **não** devolve `_count` (desestruturar junto com `passwordSetAt`). Os retornos de criação/edição que hoje forçam `invitePending: true` passam a forçar também `inviteSent` coerente (`true` quando o convite foi emitido ali — `sendInvite`/`holdInvite` gravam o link).
- Limitação herdada (registrar em `docs/tech-debt.md`): `issue()` grava o link antes da entrega; se e-mail e WhatsApp falharem, a pessoa aparece como "Convite enviado" e sai do lote — o reenvio individual resolve.

- [ ] **Step 1: Testes**

```ts
it('counts only active, never-invited contacts with at least one active client')
// fixtures: never invited ✓; invited not accepted ✗; password set ✗; inactive ✗; only deactivated clients ✗
it('importId narrows to contacts of clients created by that import')
it('answers how many will go and queues one job; 0 → no job')
it('a second request while the job waits is 409')
it('processing sends one invite per person and a rerun sends nobody again')        // sendInvite spied, INVITE rows created
it('requestPendingInvites adds a real job to the BullMQ queue (id without ":")')   // against the real Queue: catches "Custom Id cannot contain :"
it('the list response has inviteSent and no _count')
it('the portal users list says inviteSent false before and true after')
it('ORG_MEMBER gets 403')
```

- [ ] **Step 2:** Rodar → FAIL. **Step 3:** Implementar; `startPendingInvitesWorker()` em `worker.ts`; `INVITE_BATCH_INTERVAL_MS` em `.env.example` (comentário pt-BR: intervalo entre convites do envio em lote, para o WhatsApp não bloquear o número); catálogo `'POST /client-users/invites/send-pending': { summary: 'Enviar convites a quem nunca recebeu', description: 'Só contatos ativos, sem senha e sem convite anterior, com algum cliente ativo. Quem já foi convidado segue no reenvio individual. Envia pela fila, com intervalo entre as pessoas. 409 se um envio já está em andamento.', body: sendPendingInvitesSchema }`; regenerar docs.
- [ ] **Step 4:** PASS.
- [ ] **Step 5: Commit** — `feat(api): envio em lote de convites para quem nunca recebeu`

---

### Task 11: Limpeza das importações

**Files:**
- Create: `apps/api/src/workers/client-imports-purge.cron.ts`
- Modify: `apps/api/src/worker.ts`
- Test: `apps/api/src/workers/client-imports-purge.cron.test.ts`

**Interfaces:**
- Produces: `purgeClientImports(now?: Date): Promise<{ previews: number; rows: number }>` — apaga `ClientImport` `PREVIEW` com `createdAt` < now − 7 dias (linhas vão em cascata); apaga `ClientImportRow` de importações `DONE`/`FAILED` com `finishedAt` < now − 90 dias (a `ClientImport` fica com os totais). `startClientImportsPurgeCronWorker()` no padrão de `password-links-purge.cron.ts`, `pattern: '15 4 * * *'`, `tz: 'America/Sao_Paulo'`, `jobId: 'client-imports-purge'`.

- [ ] **Step 1: Testes**

```ts
it('removes previews older than 7 days with their rows, keeps newer ones and QUEUED/RUNNING')
it('removes rows of imports finished more than 90 days ago, keeping the import and its totals')
```

- [ ] **Step 2:** FAIL. **Step 3:** Implementar + registrar em `worker.ts` (log `crons`). **Step 4:** PASS.
- [ ] **Step 5: Commit** — `feat(api): limpeza das prévias e linhas antigas de importação`

---

### Task 12: Web — página "Importar planilha"

**Files:**
- Create: `apps/web/src/lib/download.ts`
- Create: `apps/web/src/pages/app/clients/ClientImport.tsx`
- Create: `apps/web/src/pages/app/clients/clientImportStatus.ts` (rótulos e helpers puros)
- Modify: `apps/web/src/router.tsx` (`clients/import`, `MANAGER_ROLES`), `apps/web/src/pages/app/Clients.tsx` (botão "Importar planilha" ao lado de "Novo cliente"), `apps/web/src/types/index.ts` (`ClientImportView`, `ClientImportSummary` espelhando a Task 6)
- Test: `apps/web/src/pages/app/clients/ClientImport.test.tsx`, `apps/web/src/pages/app/clients/clientImportStatus.test.ts`

**Interfaces:**
- Consumes: rotas das Tasks 4, 6, 8, 9, 10.
- Produces: `downloadFile(url: string, fallbackName: string): Promise<void>` — `api.get(url, { responseType: 'blob' })`, nome do `Content-Disposition` se houver, `URL.createObjectURL` + `<a download>` + `revokeObjectURL`; erro com corpo blob → lê o JSON e lança a `message` (para o toast).
- Produces: `importStatusLabel(status: ClientImportStatus): string` → `PREVIEW 'Prévia'`, `QUEUED 'Na fila'`, `RUNNING 'Importando'`, `DONE 'Concluída'`, `FAILED 'Falhou'`.

Tela (`/app/clients/import`, `PageHeader` "Importar clientes" com volta para Clientes):
1. **Baixar modelo** — botão; 409 mostra a mensagem e links para Configurações › Departamentos e Usuários.
2. **Enviar planilha** — input de arquivo `.xlsx`; ao enviar mostra a prévia: cartões "Prontos", "Ignorados (já existem)", "Com erro"; `blockReason` em destaque quando houver; tabela de problemas (Linha, Coluna, Mensagem, nível) com filtro "Só erros"; "Baixar linhas com erro" (só se `error > 0`); botão primário **"Importar N clientes"** desligado quando `!canConfirm`.
3. **Progresso** — após confirmar, `useQuery(['client-import', id], { refetchInterval: s => QUEUED|RUNNING ? 2000 : false })`, texto `"<created + error> de <ready>"` e barra; ao concluir: resumo ("N clientes criados, M com erro"), "Baixar linhas com erro", **"Enviar convites"** (`POST /client-users/invites/send-pending { importId }` → toast `"N convites serão enviados"` ou `"Nenhum contato sem convite"`), e "Ver clientes".
4. **Histórico** — lista `GET /clients/import` (data, arquivo, quem, status, criados/erros); clicar abre a importação no passo certo.

- [ ] **Step 1: Testes** (msw)

```ts
it('shows the preview totals, the block reason and disables "Importar N clientes"')
it('filters problems to errors only')
it('confirming shows progress "120 de 300" and then the summary with "Enviar convites"')
it('"Enviar convites" posts the importId and toasts how many will go')
it('the template 409 shows the guidance with links to Departments and Users')
it('importStatusLabel maps every status')
```

- [ ] **Step 2:** `pnpm --filter web exec vitest run src/pages/app/clients` → FAIL. **Step 3:** Implementar. **Step 4:** PASS + `pnpm --filter web exec tsc --noEmit`.
- [ ] **Step 5: Commit** — `feat(web): página de importação de clientes`

---

### Task 13: Web — convites na lista de usuários do portal

**Files:**
- Modify: `apps/web/src/pages/app/settings/ClientUsers.tsx`, `apps/web/src/types/index.ts` (`inviteSent?: boolean` no tipo de usuário do portal)
- Test: `apps/web/src/pages/app/settings/ClientUsers.test.tsx` (as asserções atuais de "Convite pendente", linhas ~58-59, **mudam** para os rótulos novos; acrescentar os casos abaixo)

**Interfaces:**
- Consumes: `inviteSent` e a rota de envio em lote (Task 10).

Comportamento: etiqueta `"Convite não enviado"` (`invitePending && !inviteSent`) e `"Convite enviado"` (`invitePending && inviteSent`) no lugar de "Convite pendente"; "Reenviar convite" só aparece em "Convite enviado" (quem nunca recebeu usa o lote ou "Enviar convite", mesma rota individual); aviso no topo quando houver ativos com "Convite não enviado": `"N contatos sem convite"` + botão **"Enviar convites"** (confirmação: `"Enviar o convite de acesso ao portal para N contatos? Quem já foi convidado não recebe de novo."`) → toast com `queued`; 409 vira toast com a mensagem.

- [ ] **Step 1: Testes**

```ts
it('labels never-invited and invited-not-accepted differently')
it('shows "N contatos sem convite" and sends after confirming')
it('the 409 of a running batch becomes a toast')
```

- [ ] **Step 2:** FAIL. **Step 3:** Implementar. **Step 4:** PASS.
- [ ] **Step 5: Commit** — `feat(web): convite não enviado × enviado e envio em lote`

---

### Task 14: E2E, documentação e QA visual

**Files:**
- Create: `apps/web/e2e/flows/client-import.spec.ts`
- Modify: `apps/web/package.json` (devDependency `exceljs`, só para montar a planilha no teste)
- Create: `apps/docs/src/content/docs/escritorio/importar-clientes.md`
- Modify: `apps/docs/src/content/docs/comeco/implantacao.md` (passo 7 aponta para a página nova), `apps/docs/src/content/docs/configuracoes/acessos-ao-portal.md` (linha do "Convite pendente" → "Convite não enviado" / "Convite enviado" e o botão "Enviar convites"), `docs/SPEC.md` (seção da importação: rotas, estados, regras, envio em lote; e onde descreve `invitePending` dos usuários do portal, acrescentar `inviteSent`), `docs/tech-debt.md`. `apps/docs/.../escritorio/usuarios.md` fala da **equipe** (não muda o rótulo), conferir só se cita o portal.

- [ ] **Step 1: E2E** — `admin@g2a.com.br`: abre Clientes › Importar planilha, baixa o modelo (`page.waitForEvent('download')`), preenche 2 linhas válidas + 1 com cidade errada com exceljs, envia, vê "Prontos 2" e "Cidade não encontrada", baixa "linhas com erro", clica "Importar 2 clientes" e vê "Na fila". Em Usuários do portal, vê "Convite não enviado" num contato criado pela seed sem convite (acrescentar na `e2e-seed.ts` se não houver).
- [ ] **Step 2:** `pnpm --filter web test:e2e` (sozinho, sem a suíte da API) → PASS.
- [ ] **Step 3:** Docs: página de ajuda (o que é, pré-requisitos, passo a passo, erros comuns, convites depois); SPEC.md; implantação passo 7.
- [ ] **Step 4:** QA visual com screenshots reais (Playwright, claro e escuro): modelo bloqueado (409), prévia com erros e bloqueio do plano, prévia pronta, progresso, resumo, histórico, lista de portal com os dois estados — servidores novos em portas livres, mortos pelo PID no fim.
- [ ] **Step 5: Commit** — `docs: importação de clientes (ajuda, SPEC) e e2e`

---

### Fechamento

- [ ] `pnpm test:shared`, `pnpm --filter api test`, `pnpm --filter web test`, `pnpm --filter web test:e2e` (um de cada vez) → tudo verde; `tsc` limpo em api e web; `docker build` de api e web.
- [ ] `security-auditor` (upload, zip, fórmula, isolamento por org, rate limit, convites em lote) e `code-reviewer` na branch inteira; corrigir.
- [ ] Mensagem de merge/PR com o checklist do CLAUDE.md; migration listada para o Max aplicar.
