# Portal novo: plano por etapas

**Spec:** `docs/superpowers/specs/2026-12-27-portal-novo-design.md` (desenho e "Pedir guia atualizada"
aprovados pelo Max em 2026-12-27). **Branch:** `feat/aplicativo-cliente`. Nada sobe sem o ok dele.

**Regra:** nenhum endereço, recurso ou link da spec some. Contratos atuais da API só ganham campos.
Cada etapa fecha com testes, typecheck e commit próprios.

- [x] **1. API: Início, Conversas e Processos por empresa**
  - `GET /portal/home` ganha `todo[]` (guias não pagas, documentos pendentes ou recusados, aprovações;
    por vencimento, sem data no fim) e `newDocuments[]` (recebidos ainda não vistos). Campos atuais ficam.
  - `GET /portal/conversations?clientId=&taskId=&requestId=`: tarefas e solicitações com mensagem, última
    mensagem e não lidas. `taskId`/`requestId` incluem uma conversa ainda vazia. Nota interna nunca aparece.
  - `POST /notifications/read-by-request`: abrir a conversa de uma solicitação marca as mensagens como lidas.
  - `GET /boards?clientId=` passa a valer para o cliente; empresa sem acesso → 404.
  - `GET /portal/protocols/:id` ganha `conversationTaskId` (nulo quando o cliente não vê a tarefa).
- [x] **2. Web: moldura e Início.** Menu lateral, barra de baixo com "Mais", troca de empresa, sino, lista única.
- [x] **3. Web: Documentos, detalhe da guia e Enviar.** Inclui "Pedir guia atualizada".
- [x] **4. Web: Conversas.**
- [x] **5. Web: Processos, tarefa do processo, Solicitações, Notificações e Perfil.**
- [x] **6. Logo do escritório.** Migration aditiva, envio em Configurações, exibição no portal (nome sem logo).
- [ ] **7. Fechamento.** Conferir a lista da spec item a item, e2e no computador e no celular, telas reais nos
  dois temas, guia em `apps/docs`, `docs/SPEC.md`, resumo em `docs/novidades/`, revisão de código e segurança.
