# Envio contínuo de convites — plano de implementação

> **Para quem executa:** SUB-SKILL OBRIGATÓRIA: superpowers:executing-plans (execução nativa) ou superpowers:subagent-driven-development.

**Objetivo:** um clique cria um envio de convites do portal que termina sozinho nos próximos dias úteis, com andamento na tela.

**Arquitetura:** o envio e seus destinatários ficam no Postgres. Um verificador roda a cada minuto e põe na fila uma fatia curta (até 50 s) por escritório com envio aberto. A fila só dispara; perder o Redis não perde o envio.

**Spec:** `docs/superpowers/specs/2026-12-22-convites-continuos-design.md`

## Restrições globais
- TDD, Zod nas entradas, `AppError`, Prisma só em services, toda consulta com `organizationId`; sem `any`/`as unknown`.
- Migration só aditiva. Rota mudou: catálogo `api-docs`, `audit:routes`, `docs:api` e SPEC no mesmo commit.
- Janela: dia útil, `09:00 <= hora < 18:00` de Brasília. Intervalo: `INVITE_BATCH_INTERVAL_MS`, padrão **10000**. Teto: `INVITE_DAILY_LIMIT`, padrão 500. Tentativas: 3, em dias diferentes.
- Papéis: ORG_ADMIN e ORG_MANAGER.

## Decisões deste plano
- **Verificador a cada 1 min com fatias de 50 s** (o desenho dizia 5 min): uma fatia de 85 min prenderia o worker, atrasaria outros escritórios e não terminaria nos 25 s de um deploy. Concorrência 10.
- **Reserva antes de enviar:** `attempts + 1` e `lastAttemptAt` são gravados com condição sobre o valor lido; duas fatias simultâneas não pegam a mesma pessoa. Queda depois da reserva: a pessoa volta no dia útil seguinte e, se o link já tiver sido entregue, vira `SENT` sem novo envio.

## Foco da revisão
- Envio duplicado por concorrência, queda ou reenvio individual.
- Horário e feriado calculados em Brasília com o processo em UTC.
- Escritório A lendo, pausando ou acrescentando no envio de B; `clientIds` e `importId` de outro escritório.
- Renovação pública de link revelando se um token existiu.
- Aba antiga usando `send-pending` durante o deploy.

---

### Tarefa 1: Tabelas
**Arquivos:** `apps/api/prisma/schema.prisma`, nova migration `portal_invite_runs`.
**Produz:** `PortalInviteRun { id, organizationId, createdById?, importId?, status, createdAt, pausedAt?, finishedAt? }`; `PortalInviteRunRecipient { id, runId, clientUserId, position (autoincrement), status, attempts=0, lastAttemptAt?, finishedAt? }`; enums `PortalInviteRunStatus { RUNNING PAUSED DONE CANCELLED }` e `PortalInviteRecipientStatus { PENDING SENT FAILED SKIPPED }`.
- [ ] Teste: dois envios abertos no mesmo escritório violam o índice; um aberto e um `DONE` convivem; a mesma pessoa duas vezes no envio viola `@@unique([runId, clientUserId])`.
- [ ] Migration com `--create-only`, acrescentando `CREATE UNIQUE INDEX "portal_invite_runs_one_open" ON "portal_invite_runs"("organizationId") WHERE "status" IN ('RUNNING','PAUSED')`; índice `(runId, status, position)`; FKs em cascata, `createdBy` e `importId` com `SET NULL`.
- [ ] Aplicar em dev e teste; `db-migration-checker`; commit.

### Tarefa 2: Janela e previsão
**Arquivos:** criar `modules/client-users/invite-window.ts` e teste.
**Produz:** `isInviteWindow(now, holidays): boolean`; `nextInviteWindow(now, holidays): Date`; `estimateEnd({ pending, leftToday, dailyLimit, intervalMs, now, holidays }): Date | null`.
- [ ] Testes: 08:59, 09:00, 17:59 e 18:00 de Brasília; sexta 18:00 abre segunda 09:00; véspera de Natal; feriado do escritório; 1.200 pendentes com teto 500 terminam no terceiro dia útil; menos tempo de janela que vagas limita o dia; 0 pendente dá `null`.
- [ ] Implementar com `todayInBRT` e `isBusinessDay`; commit.

### Tarefa 3: Criar, acrescentar, consultar, pausar
**Arquivos:** criar `invite-runs.service.ts`, `invite-runs.schema.ts` e teste.
**Consome:** `neverInvitedWhere`, `invitesLeftToday`, `inviteDailyLimit`, Tarefa 2.
**Produz:** `startOrExtendRun(orgId, userId, { importId?, clientIds? }): Promise<{ created: boolean; added: number; run: InviteRunView }>`; `currentRun(orgId): Promise<InviteRunView | null>`; `pauseRun`, `resumeRun`, `cancelRun(id, orgId)`. `InviteRunView { id, status, total, sent, failed, skipped, pending, waitingNextWindow: string | null, estimatedEnd: string | null, subscriptionStopped: boolean, failures: { id, name, email }[] }`.
- [ ] Testes: cria com quem nunca recebeu; segundo clique acrescenta só os novos no fim; pausado continua pausado; dois cliques simultâneos resultam em um envio; `importId` e `clientIds` limitam e os de outro escritório dão 404; ninguém a convidar responde `added: 0` sem criar; transições inválidas dão 409; envio de outro escritório dá 404; cancelar preserva os enviados.
- [ ] Implementar com `pg_advisory_xact_lock` por escritório e `createMany({ skipDuplicates: true })`; evento na trilha de auditoria ao criar e cancelar; commit.

### Tarefa 4: Processar
**Arquivos:** criar `invite-runs.processor.ts` e teste; alterar `pending-invites.queue.ts` e `worker.ts`; mover `subscriptionStopped` para `lib/subscription.ts` e usá-la também em `client-import-runner.ts`.
**Produz:** `processRunSlice(runId, { now?, budgetMs = 50_000 }): Promise<number>`; `enqueueOpenRuns(): Promise<number>`; cron de 1 min.
- [ ] Testes: fora da janela e no teto não envia; antes de cada pessoa relê envio, assinatura, janela e teto; convidado por fora, com senha ou desativado vira `SKIPPED`; falha volta no dia seguinte e vira `FAILED` na terceira; quem falha não bloqueia os demais; duas fatias simultâneas enviam um convite por pessoa; reserva sem envio (queda) com link entregue vira `SENT`; sem pendentes vira `DONE`; 1.200 pessoas em três dias úteis simulados.
- [ ] Implementar; padrão do intervalo para 10000 em código, `.env.example` e compose; commit.

### Tarefa 5: Rotas
**Arquivos:** `client-users.routes.ts`, catálogo, `docs/SPEC.md`, docs geradas.
**Produz:** `POST /client-users/invites/runs` (201 criou, 200 acrescentou ou nada a fazer), `GET /client-users/invites/runs/current`, `POST /client-users/invites/runs/:id/{pause,resume,cancel}`; `send-pending` passa a criar ou acrescentar e responde `{ queued, waiting, dailyLimit }`.
- [ ] Testes: papéis, assinatura suspensa (403), limite por escritório, corpo inválido, isolamento, resposta antiga preservada.
- [ ] Remover `processPendingInvites` e o job antigo; job antigo ainda na fila durante o deploy vira `startOrExtendRun`; commit.

### Tarefa 6: Link vencido
**Arquivos:** `password-links.service.ts`, `.routes.ts`, `.schema.ts`, `openapi.ts` (PUBLIC), catálogo, SPEC, `SetPassword.tsx`.
**Produz:** `POST /auth/password/token/renew { token }` responde sempre 202 com `'Se este convite ainda puder ser renovado, enviamos um novo link para o seu e-mail.'`; envio pela fila de redefinição, para o tempo de resposta não revelar nada.
- [ ] Testes: convite vencido e atual envia só e-mail; usado, trocado, de redefinição, inventado, pessoa inativa ou com senha não enviam e respondem igual; 1 por minuto por pessoa; não consome o teto do dia.
- [ ] Tela: botão "Receber um novo link" quando há token; "Pedir um novo link" continua como alternativa; ajustar o texto do convite; commit.

### Tarefa 7: Telas do envio
**Arquivos:** criar `pages/app/settings/InviteRunPanel.tsx` e `InviteAudienceDialog.tsx` com testes; alterar `ClientUsers.tsx`, `ClientImport.tsx`, `clientImportStatus.ts`, `types/index.ts`.
- [ ] Testes: andamento, "próximos convites saem…", pausado, assinatura suspensa, concluído com não entregues; pausar, continuar e cancelar com confirmação; faixa conta só quem está fora do envio aberto; Todos ou Escolher clientes; importação leva ao andamento; atualização a cada 15 s só com envio aberto.
- [ ] Implementar; screenshots em claro e escuro, desktop e celular; commit.

### Tarefa 8: Fechamento
- [ ] e2e `invite-run.spec.ts`: criar, ver o andamento, pausar e cancelar.
- [ ] Guias `importar-clientes.md` e `acessos-ao-portal.md`; tech-debt.
- [ ] Suíte da API no Node 22, web em UTC e e2e; `code-reviewer` e `security-auditor` na branch inteira.
