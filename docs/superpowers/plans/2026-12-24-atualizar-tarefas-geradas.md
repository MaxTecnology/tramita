# Atualizar tarefas geradas (entrega 3) — plano de implementação

> **Para quem executa:** SUB-SKILL OBRIGATÓRIA: superpowers:executing-plans (execução nativa) ou superpowers:subagent-driven-development. Marcar cada passo ao concluir.

**Objetivo:** o admin muda o modelo e leva a mudança às tarefas já geradas, sem apagar nada que tenha histórico.

**Arquitetura:** uma função monta o plano de cada tarefa (limpar, ajustar, substituir, deixar) e serve à prévia e à execução. O lote reaproveita `RecurringBatch`, o worker e a tela de progresso das entregas 1 e 2. A ação dentro da tarefa usa o mesmo executor, na hora.

**Spec:** `docs/superpowers/specs/2026-12-24-geracao-por-vencimento-design.md`, seções 5 e 6 (o desenho vence este plano).

## Restrições globais
- TDD, Zod nas entradas, `AppError`, Prisma só em services, toda consulta com `organizationId`; sem `any`/`as unknown`; log com `error: err.name`.
- Migration só aditiva. Rota mudou: catálogo `api-docs`, `audit:routes`, `docs:api` e SPEC no mesmo commit. Tela mudou: e2e, telas reais em claro/escuro e celular, guia em `apps/docs`.
- Só ORG_ADMIN, com `checkSubscription`. Meses de 12 atrás a 12 à frente.
- Movimentação é sempre `isTaskPristine`, conferida com a tarefa travada (`lockTaskForPristineCheck`).
- Merge e push: cada um com ok próprio do Max.

## Decisões deste plano (o desenho não previa)
1. **Guardar o que veio do modelo.** Hoje não há como saber se título, instruções ou documento foram mexidos à mão. `Task.modelSnapshot` passa a guardar isso ao gerar e ao ajustar.
2. **Tarefas geradas antes deste deploy não têm esse registro.** Nelas, título, instruções e prioridade ficam como estão e nenhum documento é retirado; vencimento, meta, competência e documentos novos são atualizados. A prévia avisa e oferece "Atualizar também título, instruções e prioridade", desmarcado.
3. **Editar título, instruções, competência ou visibilidade de tarefa recorrente passa a entrar no histórico** e a contar como movimentação. Hoje a edição se perde em "Gerar de novo". Só recorrentes: nas OS nada muda.
4. **Tarefa já igual ao modelo não entra no lote**, para não ser recriada à toa. Aparece só na contagem.
5. **Quarto grupo na prévia, "não dá para atualizar"**, com o motivo: vínculo desligado, periodicidade mudou, local não coberto. Departamento que mudou no modelo: ajustar mantém o da tarefa e avisa.
6. **Substituta gerada de novo herda a ligação** com a desconsiderada. Substituta excluída libera reconsiderar a antiga, que volta a ser a da ocorrência.
7. As rotas antigas (`/tasks/:id/regenerate`, `/assignments/bulk-regenerate`) ficam uma entrega, para abas abertas.

## Foco da revisão
- Tarefa com histórico apagada: movimentação entre prévia, confirmação e execução.
- Duas ativas na mesma ocorrência, ou nenhuma: substituir que falha no meio, dois lotes juntos, conferência das 6h junto, reconsiderar uma substituída.
- Ajuste com efeito colateral: conclusão sozinha, aviso ao cliente sem marcar, trabalho manual sobrescrito.
- Documento retirado que alguém incluiu à mão, ou que já tem arquivo.
- Modelo editado entre a prévia e a confirmação; escritório A usando ids de B.

---

### Tarefa 1: Migrations e registro do modelo
**Arquivos:** `apps/api/prisma/schema.prisma`; migrations `recurring_update_enums` (só valores de enum) e `recurring_task_updates`; criar `recurring-templates/model-snapshot.ts` e teste; `generate-occurrence.ts`; `tasks.service.ts` (`updateTask`).
**Produz:**
- `Task.modelSnapshot Json?`; `Task.replacesTaskId String? @unique` (relação consigo mesma, `SetNull`).
- `RecurringBatch.kind` (`GENERATE` padrão, `UPDATE`), `RecurringBatch.options Json?`; `RecurringBatchItem.action` (`REGENERATE`, `ADJUST`, `REPLACE`, nulo ao gerar) e `sourceTaskId String?`; `RecurringBatchItemStatus` + `UPDATED`, `MOVED`; `NotificationEvent` + `RECURRING_TASKS_ADJUSTED`.
- `type ModelSnapshot = { title: string; description: string | null; priority: Priority; requests: string[]; deliveries: string[] }`; `snapshotOf(template): ModelSnapshot`; `readSnapshot(value: Prisma.JsonValue | null): ModelSnapshot | null` (Zod; inválido vira nulo).
- [x] Testes: tarefa gerada nasce com o registro; editar título de recorrente grava `details_changed` e `isTaskPristine` passa a `false`; editar título de OS não grava.
- [x] Ver falhar; implementar; `db-migration-checker`; testes de `recurring-templates` e `tasks`; commit.

### Tarefa 2: Plano de cada tarefa e prévia
**Arquivos:** criar `recurring-templates/task-updates.plan.ts`, `task-updates.schema.ts` e testes.
**Produz:** `planTaskUpdates(db, organizationId, input: TaskUpdateInput): Promise<TaskUpdatePlan>`; `previewTaskUpdates(organizationId, input): Promise<TaskUpdatePreview>`.
- `TaskUpdateInput = { templateId; months: string[]; clientIds?: string[] } | { taskId }` + `overwriteText: boolean`.
- Cada linha: `{ taskId, clientId, clientName, duePeriod, group: 'CLEAN'|'MOVED'|'CLOSED'|'EQUAL'|'BLOCKED', movements: string[], changes: { field, before, after }[], reason?: string }`; no topo, contagens e `modelHash` (sha256 do modelo com documentos e regras de local).
- `movementsOf(tx, taskId): Promise<string[]>` em `task-pristine.ts`, com as mesmas checagens de `isTaskPristine` (que passa a usá-la), em pt-BR: "conversa", "documento enviado", "aviso enviado", "entrega", "aprovação", "alteração manual".
- [x] Testes: um por grupo; vencimento 10→15 mostra antes e depois; título editado à mão não aparece em `changes`; tarefa sem registro só com `overwriteText`; documento incluído à mão nunca sai; documento do modelo com arquivo não sai; periodicidade trocada → `BLOCKED`; ids de outro escritório → 404.
- [x] Ver falhar; implementar; commit.

### Tarefa 3: Executar numa tarefa
**Arquivos:** criar `recurring-templates/task-updates.apply.ts` e teste; `generate-occurrence.ts` (`replace` ganha `mode: 'DELETE' | 'DISREGARD'` e `reason`); `tasks.service.ts` (extrair `disregardInTx`; `reconsiderTask`); `audit.types.ts` (`task.adjusted`, `task.replaced`); `status-writers.test.ts`.
**Produz:** `applyTaskUpdate({ organizationId, taskId, action, reason?, overwriteText, actor, batchItemId? }): Promise<{ status: 'CREATED'|'UPDATED'|'MOVED'|'EQUAL'; taskId: string } | { status: 'FAILED'; errorMessage: string }>`.
- `REGENERATE` com movimentação devolve `MOVED` e não toca na tarefa. `ADJUST` recalcula o plano com a tarefa travada, grava histórico e trilha e atualiza `modelSnapshot`. `REPLACE` exige motivo (mínimo `REASON_MIN`), desconsidera e gera na mesma transação.
- Ajuste: documento novo → "Com impedimento", sem aviso; saiu o último pendente → volta a "Aberta", nunca "Concluída".
- [x] Testes: comentário entre prévia e execução → `MOVED`, tarefa intacta; geração que falha em `REPLACE` → antiga continua ativa; dois `REPLACE` ao mesmo tempo → uma ativa; ajuste com conclusão automática ligada não conclui e não enfileira aviso; reconsiderar substituída → 409 com o id da nova; substituta regenerada mantém a ligação; substituta excluída → reconsiderar a antiga funciona e a conferência das 6h não cria outra.
- [x] Ver falhar; implementar; testes de `tasks`, `requests` e `recurring-templates`; commit.

### Tarefa 4: Lote, aviso opcional e rotas
**Arquivos:** criar `recurring-templates/task-updates.service.ts`; `batches.processor.ts` (desvio por `kind`), `batches.service.ts` (contagens novas), `recurring-notices.ts`, `workers/recurring-notice-delivery.ts`, `lib/template.ts` (texto padrão e variáveis), rotas, `api-docs/work.ts`, SPEC.
**Produz:** `POST /recurring-templates/:id/task-updates/preview`, `POST /recurring-templates/:id/task-updates` → `{ batchId }`; `POST /tasks/:id/model-update/preview`, `POST /tasks/:id/model-update` → resultado da Tarefa 3.
- Corpo da confirmação: seleção + `modelHash`, `movedAction: 'ADJUST'|'REPLACE'|'KEEP'`, `perTask?: { taskId, action }[]`, `reason?`, `overwriteText`, `notifyClients` (padrão `false`).
- `modelHash` diferente → 409 "O modelo mudou depois da prévia. Confira de novo."
- Aviso marcado: um por cliente, com a lista das ajustadas, mesmas chaves, departamentos, horário e ritmo do aviso de criação. Limpa ou substituída usa o aviso normal de tarefa nova.
- [x] Testes: lote interrompido e retomado não repete; gerente → 403; lote de outro escritório → 404; sem marcar, nenhum aviso; marcado, um por cliente; assinatura interrompida para o lote; `REPLACE` sem motivo → 422.
- [x] Ver falhar; implementar; `audit:routes`, `docs:api`; commit.

### Tarefa 5: Telas
**Arquivos:** criar `apps/web/src/components/recurring/TaskUpdateDialog.tsx`, `TaskUpdateRows.tsx`, `hooks/useTaskUpdates.ts`; `RecurringTemplateManage.tsx`, `TaskDrawer.tsx`, `BatchProgress.tsx`, tela de Mensagens (evento novo), `types/index.ts`; guia em `apps/docs`; e2e.
- "Atualizar tarefas geradas" entra no lugar de "Regenerar selecionados"; na tarefa, "Atualizar pelo modelo" entra no lugar de "Gerar de novo".
- Diálogo: mês e clientes → grupos com contagem → lista do grupo B com o que cada tarefa tem e "antes → depois" → escolha geral e por cliente → confirmar → progresso → resultado, com as que mudaram de grupo.
- Substituir mostra: "Documento já enviado fica na tarefa antiga e será pedido de novo."
- Tarefa desconsiderada e a nova mostram o link uma para a outra.
- [x] Testes de componente: ajuste vem escolhido; aviso vem desmarcado; substituir sem motivo não confirma; 409 refaz a prévia.
- [x] e2e: muda o vencimento do modelo, limpa uma sem movimentação e ajusta uma com conversa, que continua lá.
- [x] Telas reais em claro/escuro, celular e lote grande; guia; commit.

### Tarefa 6: Fechamento
- [x] Suítes completas (API em partes, web, e2e), `tsc`, builds Docker, `prisma migrate diff`.
- [x] `security-auditor`, `db-migration-checker` e `code-reviewer`; corrigir achados com teste.
- [x] Atualizar este plano, o desenho e a memória; pedir ok do merge e, depois, do push. (Em produção desde 2026-12-24.)

## Decisões tomadas na revisão

- Tarefa de antes do registro do modelo, sem movimentação mas com texto ou visibilidade diferente: não é apagada ("possível edição à mão"). Antes desta entrega a edição não deixava rastro.
- O aviso de ajuste segue os canais do escritório e da recorrência, mas não a chave "Tarefa criada": é um pedido explícito (decisão do Max depois do primeiro deploy, que seguia a chave). A prévia diz a quem ele chega (`noticeReach`).
- Terceira migration, `20261225090200_task_id_indexes`: cinco tabelas eram lidas por tarefa sem índice.
- Limites do modelo recorrente: 50 documentos por lista, nome e título com 200 caracteres, instruções com 10.000.
- No deploy: usar "Atualizar tarefas geradas" só depois que o worker novo estiver no ar. O antigo encerraria o lote sem atualizar nada.
- As rotas `POST /tasks/:id/regenerate` e `bulk-regenerate` ficaram para abas abertas no primeiro deploy e foram removidas em 2026-12-26.
