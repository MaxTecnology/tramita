import type { RouteDocs } from '@/api-docs/types'
import { createBoardSchema, listBoardsQuerySchema, searchQuerySchema, updateBoardSchema } from '@/modules/boards/boards.schema'
import { assumeBulkSchema, assumeTaskSchema, createTaskSchema, listTasksQuerySchema, moveTaskSchema, reconsiderTaskSchema, updateTaskSchema } from '@/modules/tasks/tasks.schema'
import { createCommentSchema } from '@/modules/comments/comments.schema'
import { addOSToProcessSchema, listOSQuerySchema, openOSSchema, osDashboardQuerySchema, releaseEarlySchema } from '@/modules/os/os.schema'
import { createOSModelSchema, listOSModelsQuerySchema, updateOSModelSchema } from '@/modules/os-models/os-models.schema'
import { createProcessTemplateSchema, updateProcessTemplateSchema } from '@/modules/process-templates/process-templates.schema'
import { createDelayReasonSchema, setDelayReasonSchema, updateDelayReasonSchema } from '@/modules/delay-reasons/delay-reasons.schema'
import {
  bulkGenerateSchema, bulkRegenerateSchema, assignmentsQuerySchema, createAssignmentSchema, createTemplateSchema, updateAssignmentSchema, updateTemplateSchema,
  generationRuleSchema, previewRuleSchema, skipOccurrencesSchema,
} from '@/modules/recurring-templates/recurring-templates.schema'
import { batchSchema } from '@/modules/recurring-templates/batches.schema'
import { applyTaskUpdateSchema, previewTaskUpdateSchema, previewTaskUpdatesSchema, startTaskUpdatesSchema } from '@/modules/recurring-templates/task-updates.schema'
import { createHolidaySchema, holidayDaysQuerySchema, listHolidaysQuerySchema } from '@/modules/holidays/holidays.schema'
import { createDepartmentSchema, listDepartmentsQuerySchema, updateDepartmentSchema } from '@/modules/departments/departments.schema'
import { closeApprovalSchema } from '@/modules/approvals/approvals.schema'
import { addDeliverableSchema, addDocumentItemSchema, reviewDocumentRequirementSchema } from '@/modules/task-documents/task-documents.schema'

// The office's work: processes (boards), service orders, tasks and what configures them
export const WORK_DOCS: RouteDocs = {
  'GET /boards': { summary: 'Listar processos', description: 'A equipe vê os do seu escopo; o cliente, os dos clientes e departamentos a que tem acesso.', querystring: listBoardsQuerySchema },
  'GET /boards/:id': { summary: 'Processo com colunas e tarefas' },
  'GET /boards/:id/tasks/search': { summary: 'Buscar tarefas no processo', querystring: searchQuerySchema },
  'POST /boards': { summary: 'Abrir processo', description: 'A partir de um modelo de processo: cria as colunas e as OS do modelo para o cliente.', body: createBoardSchema },
  'PATCH /boards/:id': { summary: 'Alterar processo', body: updateBoardSchema },
  'GET /boards/:id/stage-times': { summary: 'Tempo gasto em cada etapa do processo' },
  'POST /boards/:id/os': { summary: 'Incluir OS em processo aberto', body: addOSToProcessSchema },
  'PATCH /boards/:id/delay-reason': { summary: 'Informar motivo de atraso do processo', body: setDelayReasonSchema },

  'POST /columns/:columnId/tasks': { summary: 'Criar tarefa na coluna', body: createTaskSchema },
  'GET /tasks': { summary: 'Listar tarefas', description: 'Minhas tarefas, do departamento ou do escritório, conforme o papel e os filtros.', querystring: listTasksQuerySchema },
  'POST /tasks/assume-bulk': { summary: 'Assumir várias tarefas', body: assumeBulkSchema },
  'POST /tasks/:id/assume': { summary: 'Assumir tarefa', description: 'Falha com 409 se outra pessoa assumiu antes (`expectedAssigneeId`).', body: assumeTaskSchema },
  'PATCH /tasks/:id/move': { summary: 'Mover ou reordenar tarefa no quadro', description: '`position` é o índice na coluna de destino. Na mesma coluna só reordena (sem histórico nem aviso); entre colunas dispara a notificação de etapa para o cliente quando a tarefa é visível a ele. Coluna que desconsidera exige `reason` (5 a 500 caracteres, 422 sem ele). Tarefa desconsiderada só sai da coluna pelo admin (403 para os demais); se o status sai de desconsiderada, é reconsiderar: exige `reason` e não avisa o cliente. Reordenar dentro da mesma coluna continua livre.', body: moveTaskSchema },
  'PATCH /tasks/:id': { summary: 'Alterar tarefa', description: 'Título, prazo, prioridade, status, responsável (pode ser de outro departamento) e visibilidade para o cliente. `status: DISREGARDED` exige `reason` (5 a 500 caracteres, 422 sem ele); fica no histórico e na trilha de auditoria. Tirar o status de desconsiderada é reconsiderar: só o admin (403) e com `reason` (422 sem ele), sem aviso ao cliente.', body: updateTaskSchema },
  'POST /tasks/:id/reconsider': { summary: 'Reconsiderar tarefa desconsiderada', description: 'Volta a tarefa para o status e a coluna que tinha antes de ser desconsiderada (coluna apagada: primeira coluna de status aberto, senão a primeira). Exige `reason` (5 a 500 caracteres, 422 sem ele); 422 se a tarefa não está desconsiderada. Fica no histórico e na trilha de auditoria; o cliente não é avisado.', body: reconsiderTaskSchema, roles: ['Admin'] },
  'GET /tasks/:id/history': { summary: 'Histórico da tarefa' },
  'DELETE /tasks/:id': { summary: 'Excluir tarefa', description: 'Só tarefa sem histórico; com histórico, use Desconsiderar (409). Fica na trilha de auditoria com a cópia da tarefa.' },
  'GET /tasks/:id/actions': { summary: 'O que a tela da tarefa pode oferecer', description: '`canDelete` (admin ou gerente, tarefa sem histórico) e `canReconsider` (admin, tarefa desconsiderada).' },
  'POST /tasks/:id/regenerate': { summary: 'Gerar de novo tarefa de recorrência', description: 'Refaz a tarefa a partir do modelo recorrente atual. Só tarefa sem histórico (mesma regra de excluir, inclusive aviso já enviado ao cliente); a cópia da antiga fica na trilha de auditoria.' },
  'POST /tasks/:id/model-update/preview': { summary: 'Prévia de atualizar uma tarefa pelo modelo', description: 'A mesma resposta da prévia por recorrência, só com esta tarefa. Nada é gravado.', body: previewTaskUpdateSchema },
  'POST /tasks/:id/model-update': { summary: 'Atualizar uma tarefa pelo modelo', description: 'Feito na hora. Sem movimentação, a tarefa é gerada de novo. Com movimentação, `movedAction` decide: `ADJUST` muda a própria tarefa; `REPLACE` desconsidera (com `reason`) e gera outra no lugar, na mesma transação. `planHash` diferente do atual → 409. Responde `result` e o `taskId` que passa a valer.', body: applyTaskUpdateSchema },
  'POST /tasks/:id/release': { summary: 'Liberar OS antes da dependência', description: 'Com justificativa.', body: releaseEarlySchema, roles: ['Admin', 'Gerente'] },
  'PATCH /tasks/:id/delay-reason': { summary: 'Informar motivo de atraso da tarefa', body: setDelayReasonSchema },

  'GET /tasks/:taskId/comments': { summary: 'Comentários da tarefa', description: 'O cliente não recebe os comentários internos.' },
  'POST /tasks/:taskId/comments': { summary: 'Comentar na tarefa', description: '`isInternal: true` deixa o comentário só para a equipe (ignorado quando quem escreve é o cliente).', body: createCommentSchema },
  'DELETE /comments/:id': { summary: 'Apagar comentário' },

  'GET /tasks/:id/documents': { summary: 'Documentos pedidos e entregues da tarefa' },
  'POST /tasks/:id/documents/requests': { summary: 'Pedir documento ao cliente', body: addDocumentItemSchema },
  'POST /tasks/:id/documents/deliveries': { summary: 'Prever documento a entregar ao cliente', body: addDeliverableSchema },
  'PATCH /tasks/:id/documents/requests/:reqId': { summary: 'Aprovar ou recusar documento enviado pelo cliente', description: 'Envie `attachmentId` (o arquivo que a pessoa viu): se o cliente trocou ou removeu o arquivo nesse meio-tempo, responde 409 e nada muda.', body: reviewDocumentRequirementSchema },
  'POST /tasks/:id/documents/deliveries/:reqId/upload': { summary: 'Enviar documento ao cliente', upload: {} },
  'POST /tasks/:id/documents/deliveries/:reqId/check': { summary: 'Conferir arquivo antes de entregar', description: 'Lê o arquivo e avisa se não parece ser o documento esperado; não salva nada.', upload: {} },
  'POST /tasks/:id/documents/requests/:reqId/upload': { summary: 'Anexar pelo escritório documento pedido ao cliente', upload: {} },

  'POST /tasks/:id/attachments': { summary: 'Anexar arquivo à tarefa', description: 'PDF, imagem e documentos de escritório; o conteúdo precisa bater com a extensão.', upload: {} },
  'GET /tasks/:id/attachments': { summary: 'Anexos da tarefa' },
  'DELETE /tasks/:id/attachments/:attachmentId': { summary: 'Apagar anexo', description: 'Recusado quando o arquivo está ligado a um documento ou protocolo.' },

  'GET /tasks/:id/approvals': { summary: 'Aprovações pedidas ao cliente nesta tarefa' },
  'POST /tasks/:id/approvals': { summary: 'Pedir aprovação ao cliente', description: 'O arquivo a aprovar vai depois dos campos.', upload: { fields: { title: 'O que o cliente deve aprovar (até 200 caracteres)', message: 'Mensagem ao cliente (opcional)' } } },
  'POST /approvals/:id/close': { summary: 'Encerrar aprovação sem resposta do cliente', description: 'JSON `{ reason, note }`, ou multipart com os mesmos campos antes de um print opcional como prova.', body: closeApprovalSchema },

  'GET /os': { summary: 'Lista de OS', querystring: listOSQuerySchema },
  'POST /os': { summary: 'Abrir OS avulsa para um cliente', body: openOSSchema },
  'GET /dashboard/os': { summary: 'Painel de OS: no prazo, atrasadas, aguardando cliente', querystring: osDashboardQuerySchema },

  'GET /os-models': { summary: 'Listar modelos de OS', querystring: listOSModelsQuerySchema },
  'GET /os-models/:id': { summary: 'Detalhe do modelo de OS' },
  'POST /os-models': { summary: 'Criar modelo de OS', description: 'Departamento, prazo interno em dias úteis, documentos pedidos e entregues.', body: createOSModelSchema },
  'PATCH /os-models/:id': { summary: 'Alterar modelo de OS', body: updateOSModelSchema },
  'DELETE /os-models/:id': { summary: 'Arquivar modelo de OS' },

  'GET /process-templates': { summary: 'Listar modelos de processo' },
  'GET /process-templates/:id': { summary: 'Detalhe do modelo de processo' },
  'POST /process-templates': { summary: 'Criar modelo de processo', description: 'Colunas e as OS de cada uma, com dependências.', body: createProcessTemplateSchema },
  'PATCH /process-templates/:id': { summary: 'Alterar modelo de processo', body: updateProcessTemplateSchema },
  'DELETE /process-templates/:id': { summary: 'Arquivar modelo de processo' },

  'GET /delay-reasons': { summary: 'Listar motivos de atraso' },
  'POST /delay-reasons': { summary: 'Criar motivo de atraso', body: createDelayReasonSchema },
  'PATCH /delay-reasons/:id': { summary: 'Alterar motivo de atraso', body: updateDelayReasonSchema },
  'DELETE /delay-reasons/:id': { summary: 'Remover motivo de atraso' },

  'GET /recurring-templates': { summary: 'Listar tarefas recorrentes' },
  'GET /recurring-templates/failed-generations': { summary: 'Gerações que falharam', description: 'O gerente vê só os clientes que ele acompanha.' },
  'GET /recurring-templates/missing': { summary: 'Tarefas recorrentes sem gerar', description: 'Vencimentos dos meses já abertos que ficaram fora da geração automática (antes do início do vínculo) e não foram gerados nem dispensados. O gerente vê só os clientes que ele acompanha.' },
  'GET /recurring-templates/generation-rule': { summary: 'Dia de geração do escritório', description: 'Todo dia `day`, o sistema gera as tarefas que vencem no mês seguinte.' },
  'PUT /recurring-templates/generation-rule': { summary: 'Mudar o dia de geração do escritório', description: 'De 1 a 28. Fica na trilha de auditoria. Vale na próxima conferência diária (6h).', body: generationRuleSchema },
  'POST /recurring-templates/generation-rule/preview': { summary: 'Prévia de uma mudança na geração', description: 'Nada é gravado. Diz os meses que a mudança abre agora (`months`), quantas tarefas a próxima conferência cria por causa dela (`tasks`) e o primeiro mês ainda não aberto (`firstUnopenedMonth`), a partir do qual vale uma periodicidade nova. Sem `templateId`, só `day`.', body: previewRuleSchema },
  'POST /recurring-templates/occurrences/skip': { summary: 'Dispensar gerações', description: 'A conferência diária não gera mais essas tarefas e a falha sai do alerta; uma pessoa ainda pode gerar depois. O que já tem tarefa não muda. `duePeriod` é o mês (`2027-02`) ou a semana (`2027-W05`) do vencimento. Fica na trilha de auditoria.', body: skipOccurrencesSchema },
  'GET /recurring-templates/by-client/:clientId': { summary: 'Recorrências de um cliente', description: 'As ativas do escritório: `linked` e desde qual mês (`startMonth`), se o departamento atende o cliente (`served`) e se o local dele tem vencimento (`inPlace`).' },
  'POST /recurring-templates/batches/preview': { summary: 'Prévia de um lote de tarefas recorrentes', description: 'Nada é gravado. Conta os vínculos novos, o que será criado, o que já existe, o que foi dispensado ou excluído antes, o que já nasce vencido e, em `problems`, quem não pode receber e por quê (até 200). `link: true` vincula os `clientIds` às `templateIds`; sem listas, vale para o escritório inteiro. `months` são meses de vencimento, de 12 atrás a 12 à frente. Mais de 10.000 vínculos e tarefas → 422.', body: batchSchema },
  'POST /recurring-templates/batches': { summary: 'Vincular e gerar tarefas recorrentes em lote', description: 'Grava os vínculos e o lote e responde 202 com `batchId`; a criação roda em segundo plano, com um aviso por cliente. O controle automático de um vínculo novo começa no primeiro mês escolhido; mês já aberto que ficou de fora é dispensado. Sem `months`, só vincula, e o controle começa no próximo mês a abrir. Um lote por vez em cada escritório; mais de 10 abertos → 409. Fica na trilha de auditoria.', body: batchSchema },
  'POST /recurring-templates/:id/task-updates/preview': { summary: 'Prévia de atualizar as tarefas já geradas', description: 'Nada é gravado. Compara as tarefas dos `months` (de vencimento) com o modelo como está agora e separa em grupos: `CLEAN` (sem movimentação, será gerada de novo), `MOVED` (com movimentação, nunca apagada; `movements` diz o quê), `BLOCKED` (não dá para atualizar; `reason`), `CLOSED` (concluída ou desconsiderada) e `EQUAL` (já igual). `changes` traz antes e depois. `overwriteText` vale só para tarefas de antes do registro do modelo (`withoutRecord`). Lista até 1.000 por grupo de decisão; as contagens são de todas. Mais de 10.000 → 422.', body: previewTaskUpdatesSchema },
  'POST /recurring-templates/:id/task-updates': { summary: 'Atualizar as tarefas já geradas', description: 'Responde 202 com `batchId`; roda em segundo plano, no mesmo andamento dos lotes. `movedAction` vale para as tarefas com movimentação (`ADJUST`, `REPLACE` com `reason`, `KEEP`) e `perTask` muda a escolha de cada uma. `planHash` é o da prévia: se algo mudou → 409. Tarefa que teve movimentação depois disso não é apagada e volta como `moved`. `notifyClients` avisa sobre as ajustadas, um aviso por cliente, pelos canais ligados no escritório e na recorrência, mesmo com o aviso de tarefa criada desligado. Fica na trilha de auditoria.', body: startTaskUpdatesSchema },
  'GET /recurring-templates/batches': { summary: 'Lotes de tarefas recorrentes', description: 'Os 10 mais recentes, com o andamento.' },
  'GET /recurring-templates/batches/:id': { summary: 'Andamento de um lote', description: 'Totais e até 200 falhas com o motivo.' },
  'GET /recurring-templates/:id': { summary: 'Detalhe da tarefa recorrente' },
  'GET /recurring-templates/:id/assignments': { summary: 'Clientes que recebem a recorrência', querystring: assignmentsQuerySchema, description: 'O gerente vê só os clientes que ele acompanha.' },
  'GET /recurring-templates/:id/generation-log': { summary: 'Registro das gerações', description: 'O gerente vê só os clientes que ele acompanha.' },
  'POST /recurring-templates': { summary: 'Criar tarefa recorrente', body: createTemplateSchema },
  'PATCH /recurring-templates/:id': { summary: 'Alterar tarefa recorrente', body: updateTemplateSchema },
  'DELETE /recurring-templates/:id': { summary: 'Remover tarefa recorrente' },
  'POST /recurring-templates/:id/assignments': { summary: 'Incluir cliente na recorrência', body: createAssignmentSchema },
  'PATCH /recurring-templates/:id/assignments/:assignmentId': { summary: 'Alterar cliente da recorrência', body: updateAssignmentSchema },
  'DELETE /recurring-templates/:id/assignments/:assignmentId': { summary: 'Tirar cliente da recorrência' },
  'POST /recurring-templates/:id/assignments/bulk-generate': { summary: 'Gerar a competência para todos os clientes da recorrência', description: '`duePeriod` limita a um período do mês, por exemplo uma semana que falhou. Período de antes de uma troca de periodicidade gera o mês como a recorrência é hoje.', body: bulkGenerateSchema },
  'POST /recurring-templates/:id/assignments/bulk-regenerate': { summary: 'Gerar de novo a competência para os clientes da recorrência', description: 'Cada tarefa segue a regra de `POST /tasks/:id/regenerate`; as que têm histórico voltam em `failed`.', body: bulkRegenerateSchema },

  'GET /template-imports/template': { summary: 'Baixar modelo de importação de tarefas recorrentes e modelos de OS', description: 'Planilha .xlsx gerada para o escritório: abas Recorrentes, OS, Vencimento local e Documentos, com listas de departamentos e dos tipos do robô ativos (globais e do escritório). 409 sem departamento. Só o admin; até 30 por hora por escritório.' },
  'POST /template-imports': { summary: 'Enviar planilha de tarefas recorrentes e modelos de OS (prévia)', description: 'Lê o modelo do escritório, aplica as mesmas regras da tela e guarda a prévia: por aba e linha, o que será criado, o que é pulado (nome já existe no escritório) e o que tem erro, e as próximas datas de cada tarefa recorrente por local. Nada é cadastrado aqui. Planilha de outro escritório, modelo desatualizado, aba ou coluna obrigatória faltando → 422. Coluna opcional faltando ou coluna fora do modelo viram aviso (não erro). Só o admin; até 10 por hora por escritório.', upload: { file: 'Modelo .xlsx do Tramita, até 5 MB' } },
  'POST /template-imports/:id/confirm': { summary: 'Confirmar importação de tarefas e OS', description: 'Tudo ou nada, numa transação com a trava do catálogo do escritório: revalida contra o banco de agora e cria as tarefas recorrentes (com vencimento local e documentos) e os modelos de OS pelas mesmas funções da tela, sem disparar aviso nem gerar tarefa. Se algo mudou desde a prévia (nome criado na tela, departamento apagado, tipo do robô desativado), grava a prévia atualizada e responde 409 para conferir de novo; datas e avisos não contam. 409 se já confirmada, com 7 dias ou mais, ou gravada por uma versão anterior do sistema (enviar a planilha de novo); 422 se a prévia tem erro ou nada a criar, ou se a transação estourou o tempo (nada gravado; dividir a planilha); 503 se não houve conexão livre para começar ou a transação falhou por outro motivo (nada gravado; tentar de novo). Fica na trilha de auditoria. Só o admin; até 10 por hora por escritório.' },
  'GET /template-imports': { summary: 'Histórico de importações de tarefas e OS', description: 'As 50 mais recentes do escritório, com quem enviou, quem confirmou e as contagens. Prévia com mais de 7 dias aparece como EXPIRED.' },
  'GET /template-imports/:id': { summary: 'Prévia ou resultado de uma importação de tarefas e OS', description: 'Contagens, se pode confirmar, linhas por aba, problemas (aba, linha, coluna) e próximas datas; depois de importada, o que foi criado. Prévia gravada por uma versão anterior do sistema vem sem linhas, com canConfirm falso e o aviso para enviar a planilha de novo. 404 para importação de outro escritório.' },

  'GET /holidays': { summary: 'Listar feriados', description: 'Os mesmos para todo o sistema; contam no prazo em dias úteis.', querystring: listHolidaysQuerySchema },
  'GET /holidays/days': { summary: 'Dias de feriado num intervalo', querystring: holidayDaysQuerySchema },
  'POST /holidays': { summary: 'Cadastrar feriado', body: createHolidaySchema },
  'DELETE /holidays/:id': { summary: 'Remover feriado' },

  'GET /departments': { summary: 'Listar departamentos', description: 'Com `withCounts=true` (só Admin), cada departamento traz `peopleCount` (pessoas ativas) e `clientsCount` (clientes ativos atendidos).', querystring: listDepartmentsQuerySchema },
  'POST /departments': { summary: 'Criar departamento', body: createDepartmentSchema },
  'PATCH /departments/:id': { summary: 'Alterar departamento', body: updateDepartmentSchema },
  'DELETE /departments/:id': { summary: 'Remover departamento' },
}
