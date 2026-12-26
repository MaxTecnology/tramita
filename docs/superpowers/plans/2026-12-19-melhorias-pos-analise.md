# Melhorias pós-análise crítica (2026-12-19)

> Origem: análise crítica de 2026-12-19 (backend, infra/operação, frontend/produto). Max: "precisamos resolver
> tudo … com cuidado pra não alterar o que não devemos". Uma branch por fase; cada fase passa por TDD, suíte da
> API + web, e2e, build Docker e revisão antes de pedir o merge. Migrations sempre aditivas. Nenhuma limpeza
> automática de dados sem confirmação do Max.

## Fase 1 — Blindagem de produção (`fix/blindagem-producao`)

- [x] 1.1 Índices nas chaves quentes (migration aditiva): `tasks(columnId, position)`, `columns(boardId, position)`,
      `boards(organizationId, type, isActive)`, `boards(clientId)`, `attachments(taskId)`,
      `notification_logs(organizationId, createdAt)`.
- [x] 1.2 Filas sem limpeza: `notification-queue` e `document-reader-queue` com `removeOnComplete`/`removeOnFail`
      por idade; limpeza única dos jobs antigos ao subir o worker; listener `failed`/`error` em todo Worker.
- [x] 1.3 Timeout em todo fornecedor externo: MaximizeBot, Asaas, Resend, B2 (S3).
- [x] 1.4 Produtores de fila falham rápido (Redis fora não pendura a requisição); efeito colateral pós-commit
      não vira 500 de algo já gravado.
- [x] 1.5 Saúde: `/health` continua "vivo"; `/health/ready` checa banco, Redis e batimento do worker (para
      monitor externo); worker com batimento e healthcheck no compose.
- [x] 1.6 Desligamento gracioso (SIGTERM) na API e no worker.
- [x] 1.7 Migration só no container da API (`RUN_MIGRATIONS`), não no worker.
- [x] 1.8 Variáveis de ambiente validadas na subida (conservador: só o que hoje já quebra sem a variável).
- [x] 1.9 Containers: usuário não-root, limite de memória, rotação de logs do Docker.
- [x] 1.10 Backup: runbook de backup/restauração (Dokploy → B2) + teste de restauração documentado.
      **Depende do Max**: backup do Postgres e persistência do Redis ficam no painel do Dokploy.
- [x] 1.11 Retenção de `notification_logs`: **decisão do Max — fica para sempre** (prova de pendências de anos
      anteriores). Sem limpeza; índice por período já criado.
- [x] 1.12 Excluir tarefa não pode apagar a prova de quem fez o quê (hoje o histórico vai junto em cascata).
      Entregue em `feat/prova-auditoria`: só tarefa sem histórico pode ser excluída, e a exclusão fica na trilha.

## Fase 2 — Prazo e dinheiro

- [x] 2.1 Recorrentes recuperam dias perdidos (janela de N dias, idempotente pelo log de geração); falha de
      cálculo logada; última execução visível no `/health/ready`.
- [x] 2.2 Avisos: falha transitória de envio tenta de novo; nova tentativa não reenvia a quem já recebeu.
- [ ] 2.3 Prévia de vencimento calculada pela API (mesma regra, feriados do escritório), não por cópia no front.
- [x] 2.4 Erro da API não aparece como lista vazia: estado padrão carregando/erro/vazio com "tentar de novo".
      Entregue em `fix/erros-de-carregamento` (plano `2026-12-26-erros-de-carregamento-e-debitos.md`).
- [ ] 2.5 Efeitos de mover tarefa (liberar OS dependentes, concluir processo) sem ficar pela metade.

## Fase 3 — Deploy e operação

- [ ] 3.1 Deploy só depois do CI verde (webhook do Dokploy chamado pelo CI; auto-deploy desligado no painel).
- [ ] 3.2 Scripts de operação versionados (`--dry-run`, transação, log): diagnosticar filas, marcar importação
      presa como FAILED, reenfileirar job.

## Fase 4 — Escala e evolução

- [ ] 4.1 Paginação: processos, guias, solicitações, clientes (+ seletor de cliente com busca).
- [x] 4.2 Divisão do bundle por rota (`lazy`) no escritório e no Master.
- [ ] 4.3 Teste automático de isolamento entre escritórios sobre todas as rotas (probe do `audit:routes`).
- [ ] 4.4 Tela Tarefas em tempo real; recarregar dados ao reconectar o stream. (2026-12-26: a recarga ao
      reconectar foi entregue; a lista de Tarefas só ouve o quadro da tarefa aberta.)
- [ ] 4.5 Permissões da tarefa vindas da API; dividir o `TaskDrawer` (equipe × cliente).
- [ ] 4.6 Suíte da API em paralelo (um banco por processo de teste).
- [ ] 4.7 Ciclo de dependência entre módulos (regra no CI) e tipos de resposta no OpenAPI — incremental.

## Fase 5 — Produto (desenho rápido com o Max antes)

- [ ] 5.1 Copiar linha digitável / PIX da guia no portal.
- [ ] 5.2 Checklist de implantação no app + biblioteca de obrigações padrão.
- [ ] 5.3 Portal no celular: navegação inferior e processo em etapas.
- [ ] 5.4 Glossário único (app + ajuda).
