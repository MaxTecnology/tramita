# Cliente troca ou remove documento enviado — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** O cliente troca ou remove um arquivo enviado enquanto o escritório não começou a conferir, com registro no histórico e aviso à equipe, e um visual de arquivo/botões no lugar do link.

**Architecture:** A regra de trava vive num único helper da API (`clientCanChangeFile`) usado pelo envio, pela remoção e pela resposta das listas (campo `clientCanChange`), para a web nunca recalcular a regra. Remover não apaga o arquivo: marca o anexo `REMOVED_BY_CLIENT` e volta o pedido a `PENDING`. A web ganha um componente de linha de documento do cliente usado nas duas telas.

**Tech Stack:** Fastify + Prisma 6 (migration aditiva), React 19 + TanStack Query, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-03-cliente-remove-documento-design.md`

## Global Constraints
- Produção com clientes: migration só **adiciona** o valor `REMOVED_BY_CLIENT` ao enum `AttachmentReview`; nenhum dado existente muda.
- Trava do cliente: pode trocar/remover só com pedido `UPLOADED` **e** tarefa fora de `STARTED`, `DONE`, `DISREGARDED` **e** sem registro `assumed` no histórico (assumir também trava — Max, 2026-12-03). `PENDING`/`REJECTED` aceitam envio mesmo com tarefa `STARTED`.
- Mensagem de trava (409 e tela): `O escritório já está conferindo. Para trocar o arquivo, fale na conversa.`
- Histórico: ação `document_removed`, fromValue = nome do pedido, toValue = nome do arquivo. Texto: `removeu o arquivo "<arquivo>" de "<pedido>"`.
- Aviso no sino: reutiliza o tipo `DOCUMENT_UPLOADED`, título `<cliente> removeu o arquivo de "<pedido>"`.
- Rota de API mudou → catálogo `src/api-docs` + `audit:routes && docs:api` no mesmo commit; SPEC e ajuda atualizados.

## Achados da segunda análise (incorporados)
- **A1 Aprovar arquivo que não viu:** com a troca liberada, o cliente pode trocar o arquivo enquanto o escritório confere, e o "Aprovar" (hoje lê e grava sem condição) aprovaria o arquivo novo. Correção: `PATCH .../documents/requests/:reqId` passa a receber `attachmentId` (o arquivo que a pessoa viu) e grava com `updateMany where { id, status: 'UPLOADED', attachmentId }`; diferente → 409 `O cliente trocou ou removeu o arquivo enquanto você conferia. Abra o arquivo atual.` A web envia o `attachmentId` exibido.
- **A2 Aviso de impedimento para o próprio cliente:** remover volta a tarefa a `BLOCKED` e o `notifyIfBlocked` mandaria ao cliente "tarefa com impedimento" (WhatsApp/e-mail). Correção: a remoção recalcula sem esse aviso (parâmetro `silentToClient`).
- **A3 Histórico do portal:** incluir `document_removed` na lista de ações que o cliente vê (`portal.service.ts`), como já acontece com "Nada a enviar".
- **A4 Prazo da OS:** remover volta a pausar o prazo interno (aguardando cliente) — já acontece via `syncPause` no recálculo; teste garante.

## Review Focus
1. Duas abas: cliente remove enquanto o escritório aprova ao mesmo tempo → aprovação vence ou a remoção é recusada; nunca pedido `PENDING` com anexo aprovado.
2. Cliente de outro departamento/empresa chamando a remoção → 404 (escopo do `verifyTaskAccess`).
3. Remover um pedido `PENDING` (sem arquivo) ou `APPROVED` → 409 com mensagem clara.
4. Tarefa de OS em `Iniciado` com pedido `REJECTED` → cliente ainda consegue enviar o arquivo corrigido.
5. Arquivo removido continua visível para o escritório nos anexos, marcado "removido pelo cliente".

---

### Task 1: Regra e remoção na API

**Files:**
- Modify: `apps/api/prisma/schema.prisma` (enum `AttachmentReview` + `REMOVED_BY_CLIENT`), new migration `apps/api/prisma/migrations/<ts>_attachment_removed_by_client/`
- Modify: `apps/api/src/modules/task-documents/task-documents.service.ts`
- Modify: `apps/api/src/modules/inbox/inbox-events.ts`
- Modify: `apps/api/src/modules/portal/portal.routes.ts`, `apps/api/src/modules/portal/portal-overview.service.ts`
- Modify: `apps/api/src/api-docs/client.ts`, `apps/api/src/api-docs/work.ts` (body da avaliação com `attachmentId`), `apps/api/src/modules/task-documents/task-documents.schema.ts`, `apps/api/src/modules/portal/portal.service.ts`
- Test: `apps/api/src/modules/task-documents/client-file-change.test.ts` (novo)

**Interfaces:**
- Produces: `clientCanChangeFile(requirementStatus: DocumentRequirementStatus, taskStatus: TaskStatus, assumed: boolean): boolean`; `removeClientFile(taskId, requirementId, organizationId, clientUserId): Promise<TaskDocumentRequirement>`; `onDocumentRemoved(taskId: string, actor: Actor, documentName: string)`; rota `DELETE /portal/tasks/:taskId/documents/requests/:reqId/file`; campos `clientCanChange: boolean`, `fileSize: number | null`, `uploadedAt: string | null` em cada pedido de `GET /portal/document-requests` e no `present` de `listTaskDocuments` quando é o cliente.

- [ ] **Step 1: Testes que falham** em `client-file-change.test.ts`:
  - `remover volta o pedido a Pendente, guarda o arquivo como removido, registra no histórico e avisa a equipe` — após upload do cliente: DELETE → 200; pedido `PENDING`, `attachmentId` null; anexo `reviewStatus` `REMOVED_BY_CLIENT`; `taskHistory` com `document_removed`; notificação in-app para o responsável; tarefa volta a `BLOCKED`.
  - `trocar enquanto em conferência substitui o arquivo` — segundo upload do cliente com pedido `UPLOADED` → 200, anterior `REPLACED`.
  - `tarefa Iniciado trava trocar e remover` — `status: STARTED`: DELETE → 409 com a mensagem de trava; upload sobre `UPLOADED` → 409 mesma mensagem.
  - `tarefa assumida por outra pessoa trava` — após `POST /tasks/:id/assume`: DELETE → 409; também após assumir em lote.
  - `tarefa Iniciado ainda aceita envio de pedido Recusado ou Pendente` → 200.
  - `aprovado trava` → DELETE 409; `pendente sem arquivo` → DELETE 409 `Não há arquivo enviado para remover`.
  - `cliente de outro departamento` → 404.
  - `aprovar com o arquivo antigo depois que o cliente trocou → 409` e `aprovar depois que o cliente removeu → 409` (A1).
  - `remover não avisa o cliente de impedimento` — spy em `enqueueNotification` sem `TASK_BLOCKED` (A2).
  - `remover aparece no histórico do portal` (A3) e `remover volta a pausar o prazo da OS` (A4).
  - `a lista do mês traz clientCanChange, tamanho e data` — true para `UPLOADED` em tarefa aberta, false com tarefa `STARTED`.
- [ ] **Step 2:** `npx vitest run src/modules/task-documents/client-file-change.test.ts` → FAIL.
- [ ] **Step 3:** Migration aditiva (`ALTER TYPE "AttachmentReview" ADD VALUE 'REMOVED_BY_CLIENT'`) via `pnpm --filter api migrate:dev --name attachment_removed_by_client`; aplicar no banco de teste.
- [ ] **Step 4:** Implementar `clientCanChangeFile`, a trava em `uploadForRequirement` (cliente + pedido `UPLOADED` + `!clientCanChangeFile` → 409), `removeClientFile` (em transação: `updateMany` do pedido com `where { id, status: 'UPLOADED' }` para vencer a corrida com a aprovação; count 0 → 409), `trail`, `recalculateTaskStatus`, `onDocumentRemoved`. Rota com `checkSubscription`. Campos novos nas listas. Catálogo em `api-docs/client.ts`.
- [ ] **Step 5:** Testes do arquivo + `src/modules/task-documents src/modules/portal src/modules/inbox` → PASS. `pnpm --filter api audit:routes && pnpm --filter api docs:api`.
- [ ] **Step 6: Commit** `feat(portal): cliente troca ou remove arquivo enquanto o escritório não confere`.

### Task 2: Visual e ações no portal

**Files:**
- Create: `apps/web/src/components/portal/ClientDocumentRow.tsx`, `apps/web/src/components/portal/ClientDocumentRow.test.tsx`
- Modify: `apps/web/src/pages/portal/SendDocuments.tsx` (usa o componente); TaskDrawer do escritório envia `attachmentId` ao aprovar/recusar e mostra a mensagem do 409 (A1), `apps/web/src/components/shared/TaskDrawer.tsx` (bloco de documentos do CLIENT usa o componente; histórico ganha o texto de `document_removed`; anexos do escritório mostram "removido pelo cliente")
- Test: `apps/web/src/pages/portal/SendDocuments.test.tsx`

**Interfaces:**
- Consumes: campos `clientCanChange`, `fileName`, `fileUrl`, `fileSize`, `uploadedAt` e a rota DELETE da Task 1.
- Produces: `<ClientDocumentRow r closed onUpload onRemove onNotApplicable busy />`.

- [ ] **Step 1: Testes que falham** (`ClientDocumentRow.test.tsx`):
  - pendente: botão `Enviar arquivo` e botão `Nada a enviar` (não links).
  - enviado com `clientCanChange: true`: mostra cartão com nome, `Abrir`, botões `Trocar arquivo` e `Remover`; `Remover` pede confirmação (`askConfirm` com título `Remover o arquivo "<nome>"?`) e chama `onRemove`.
  - enviado com `clientCanChange: false`: sem botões, texto da trava.
  - `SendDocuments`: remover chama `DELETE .../file` e recarrega a lista.
- [ ] **Step 2:** `npx vitest run src/components/portal/ClientDocumentRow.test.tsx src/pages/portal` → FAIL.
- [ ] **Step 3:** Implementar o componente (tokens do tema; botões `Button` `variant="outline" size="sm"`; ícone de arquivo; tamanho em KB/MB; data `dd/MM HH:mm`), trocar o `RequestRow` atual por ele, e usar no TaskDrawer do cliente.
- [ ] **Step 4:** Testes web completos → PASS; `npx tsc --noEmit`.
- [ ] **Step 5:** e2e: em `e2e/flows/portal-documents.spec.ts`, o cliente envia, remove (confirma) e o pedido volta a Pendente. `pnpm --filter web test:e2e` → todos passam.
- [ ] **Step 6:** Ajuda (`portal/enviar-documentos.md`, `escritorio/documentos-da-tarefa.md`) e `docs/SPEC.md`.
- [ ] **Step 7: Commit** `feat(portal): arquivo enviado com Trocar e Remover no lugar do link`.

### Task 3: Validação na tela (produção com clientes)
- [ ] Subir API (3960) e web (5960) locais **sem watcher** no código da branch; conferir pela API que a resposta tem `clientCanChange`.
- [ ] Screenshots (claro, escuro, celular): pendente, enviado podendo trocar, remover com confirmação, travado com tarefa Iniciado; histórico e anexos do lado do escritório.
- [ ] Revisão final do branch (code-reviewer, db-migration-checker) e correções com teste.
