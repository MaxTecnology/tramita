import type { RouteDocs } from '@/api-docs/types'
import { clientBodySchema } from '@/modules/clients/clients.schema'
import { listMunicipalitiesQuerySchema } from '@/modules/municipalities/municipalities.schema'
import { documentRequestsQuerySchema, markPaidSchema, portalClientQuerySchema, conversationsQuerySchema, portalProtocolsQuerySchema } from '@/modules/portal/portal.schema'
import { approveSchema, requestChangesSchema } from '@/modules/approvals/approvals.schema'
import {
  approveRequestSchema, cancelApprovedRequestSchema, createRequestSchema, listRequestsQuerySchema, needsInfoRequestSchema, rejectRequestSchema,
} from '@/modules/requests/requests.schema'
import { createRequestCommentSchema } from '@/modules/request-comments/request-comments.schema'
import {
  cancelProtocolSchema, createProtocolSchema, listProtocolsQuerySchema, unpaidGuidesQuerySchema, updateProtocolPaymentSchema,
} from '@/modules/protocols/protocols.schema'

// The office's clients, the client portal, service requests and protocols (guides and receipts)
export const CLIENT_DOCS: RouteDocs = {
  'GET /clients': { summary: 'Listar clientes do escritório' },
  'GET /clients/lookup-cnpj/:cnpj': { summary: 'Buscar dados da empresa pelo CNPJ', description: 'Preenche razão social e endereço no cadastro, com estado e cidade (código IBGE). Consulta a BrasilAPI e, se ela estiver fora, o CNPJ.ws. `ibgeCityCode: null` quando a cidade não foi reconhecida — escolher à mão. 502 quando os dois serviços estão fora.' },
  'GET /clients/search-users': { summary: 'Buscar usuários do portal para vincular ao cliente' },
  'POST /clients': { summary: 'Cadastrar cliente', description: 'Respeita o limite de clientes do plano.', body: clientBodySchema },
  'PATCH /clients/:id': { summary: 'Alterar cliente', body: clientBodySchema },
  'DELETE /clients/:id': { summary: 'Desativar cliente', description: 'Sai das listas, o portal dele fica só para consulta (quem já tinha acesso vê o histórico, toda gravação responde 404) e nenhuma tarefa recorrente é mais gerada para ele. As tarefas abertas não mudam: `openTasks` diz quantas são. A partir daí nenhum aviso sai para o cliente e o que chegaria a ele (documento, guia, pedido, comentário, aprovação, tarefa nova) responde 409; concluir, desconsiderar, cancelar e aceitar documento continuam.' },
  'GET /clients/:id/open-items': { summary: 'O que está em aberto com o cliente', description: 'Para avisar antes de desativar: `tasks` (tarefas abertas), `unpaidGuides` (guias não pagas) e `requests` (solicitações sem resposta).' },
  'POST /clients/:id/reactivate': { summary: 'Reativar cliente', description: 'Volta a ficar ativo e o portal volta a aceitar envios, respostas e solicitações. Envia os convites ao portal que esperavam a reativação. Conta no limite de clientes do plano (422); responsável de departamento desativado ou código/CPF/CNPJ já em uso → 409.' },
  'GET /clients/:id/users': { summary: 'Usuários do portal ligados ao cliente' },
  'GET /clients/import/template': { summary: 'Baixar modelo de importação de clientes', description: 'Planilha .xlsx gerada para o escritório, com listas de departamentos/responsáveis. 409 sem departamento com alguém da equipe. Até 30 por hora por escritório.' },
  'POST /clients/import': { summary: 'Enviar planilha de importação de clientes (prévia)', description: 'Lê o modelo do escritório e guarda a prévia: linhas prontas, ignoradas (cliente já existe) e com erro, com os problemas por linha. Nada é cadastrado aqui. Célula acima de 500 caracteres (Observações: 2.000) vira erro na linha. Planilha de outro escritório, modelo desatualizado, coluna faltando ou título de coluna acima de 500 caracteres → 422. Até 10 por hora por escritório; 503 com o Redis fora do ar.', upload: { file: 'Modelo .xlsx do Tramita, até 5 MB e 2.000 linhas' } },
  'POST /clients/import/:id/confirm': { summary: 'Confirmar importação', description: 'Põe a prévia na fila; o worker cria os clientes. 409 se já confirmada ou vencida (24 h); 422 se o plano não comporta.' },
  'GET /clients/import/:id/errors.xlsx': { summary: 'Baixar as linhas com erro da importação', description: 'Planilha .xlsx com os cabeçalhos enviados e a coluna Erro, só com as linhas que não entram; todo valor como texto. 404 se não há linha com erro. Até 30 por hora por escritório.' },
  'GET /clients/import': { summary: 'Histórico de importações de clientes', description: 'As 50 mais recentes do escritório, com quem enviou e os totais.' },
  'GET /clients/import/:id': { summary: 'Prévia ou andamento de uma importação', description: 'Totais, vagas livres no plano, se pode confirmar (e por que não) e os problemas por linha. Na fila ou rodando, só os totais (problemas vazios). 404 para importação de outro escritório.' },
  'GET /clients/:id/assignments': { summary: 'Departamentos que atendem o cliente e seus responsáveis' },

  'GET /municipalities': { summary: 'Cidades de um estado (IBGE)', description: 'Código IBGE e nome, em ordem alfabética. Usado no cadastro do cliente e nas exceções de vencimento.', querystring: listMunicipalitiesQuerySchema },

  'GET /portal/clients': { summary: 'Empresas que posso acompanhar', description: 'Portal: um usuário pode acompanhar mais de uma empresa. `closed: true` = desativada pelo escritório: só as leituras respondem, toda gravação responde 404. As ativas vêm antes.' },
  'GET /portal/office': { summary: 'Nome e logo do escritório', description: '`{ name, logoUrl }`; `logoUrl` é um link temporário, ou nulo quando o escritório não enviou logo.' },
  'GET /portal/home': { summary: 'Início do portal', description: 'Pendências da empresa escolhida. `todo` junta guias a pagar, documentos a enviar e aprovações por vencimento, com o link de cada uma; `newDocuments` traz os recebidos ainda não abertos. Empresa desativada: nada em `todo`.', querystring: portalClientQuerySchema },
  'GET /portal/departments': { summary: 'Departamentos que posso acompanhar' },
  'GET /portal/tasks/:taskId/history': { summary: 'Andamento da tarefa (versão do cliente)', description: 'Só os eventos que fazem sentido para o cliente.' },
  'GET /portal/tasks/:taskId/documents': { summary: 'Documentos pedidos e entregues na tarefa, e as aprovações dela' },
  'POST /portal/tasks/:taskId/documents/requests/:reqId/upload': { summary: 'Enviar documento pedido pelo escritório', upload: {} },
  'POST /portal/tasks/:taskId/documents/requests/:reqId/not-applicable': { summary: 'Avisar que o documento pedido não se aplica', description: '409 quando o documento já foi enviado ou resolvido, ou quando o escritório já concluiu ou desconsiderou a tarefa.' },
  'DELETE /portal/tasks/:taskId/documents/requests/:reqId/not-applicable': { summary: 'Desfazer o "não se aplica"', description: '409 quando o escritório já concluiu ou desconsiderou a tarefa.' },
  'DELETE /portal/tasks/:taskId/documents/requests/:reqId/file': { summary: 'Remover o arquivo enviado', description: 'O cliente tira um arquivo mandado por engano enquanto o escritório não começou a conferir: o pedido volta a Pendente, o arquivo fica guardado como removido pelo cliente e o histórico registra. 409 quando o documento foi aprovado, a tarefa está Iniciado (ou encerrada) ou foi assumida por alguém; 409 sem arquivo enviado.' },
  'GET /portal/conversations': { summary: 'Conversas da empresa escolhida', description: 'Tarefas e solicitações com mensagem, da mais recente para a mais antiga (até 100; `hasMore` avisa que há mais). `taskId` ou `requestId` inclui uma conversa ainda sem mensagem.', querystring: conversationsQuerySchema },
  'GET /portal/document-requests/months': { summary: 'Meses com documentos pedidos', querystring: portalClientQuerySchema },
  'GET /portal/document-requests': { summary: 'Documentos pedidos no mês ("Enviar documentos")', querystring: documentRequestsQuerySchema },
  'GET /portal/services': { summary: 'Serviços que posso solicitar', description: '404 para empresa desativada pelo escritório.' },
  'POST /portal/requests': { summary: 'Solicitar serviço ao escritório', description: 'Com `idempotencyKey`, repetir o mesmo envio devolve a solicitação já criada; se o conteúdo mudou, responde 409.', body: createRequestSchema },
  'GET /portal/requests': { summary: 'Minhas solicitações' },
  'GET /portal/requests/:id': { summary: 'Detalhe da solicitação' },
  'PATCH /portal/requests/:id/cancel': { summary: 'Cancelar solicitação ainda não analisada' },
  'POST /portal/requests/:id/attachments': { summary: 'Anexar arquivo à solicitação', upload: {} },
  'GET /portal/protocols': { summary: 'Guias e protocolos da empresa', querystring: portalProtocolsQuerySchema },
  'GET /portal/protocols/:id': { summary: 'Abrir protocolo', description: 'Registra que o cliente visualizou. `conversationTaskId` diz em qual conversa falar sobre o documento (nulo quando o cliente não vê a tarefa).' },
  'GET /portal/protocols/:id/download': { summary: 'Baixar arquivo do protocolo', description: 'Registra o download e devolve um link temporário.' },
  'POST /portal/protocols/:id/pay': { summary: 'Informar pagamento da guia', description: 'JSON `{ amount }`, ou multipart com `amount` antes do comprovante (opcional).', body: markPaidSchema },
  'DELETE /portal/protocols/:id/pay': { summary: 'Desfazer o pagamento informado' },
  'POST /portal/approvals/:id/approve': { summary: 'Aprovar o que o escritório enviou', body: approveSchema },
  'POST /portal/approvals/:id/request-changes': { summary: 'Pedir ajuste no que o escritório enviou', body: requestChangesSchema },

  'GET /requests': { summary: 'Solicitações dos clientes', querystring: listRequestsQuerySchema },
  'GET /requests/pending-count': { summary: 'Quantas solicitações aguardam análise' },
  'GET /requests/:id': { summary: 'Detalhe da solicitação' },
  'POST /requests/:id/approve': { summary: 'Aceitar solicitação', description: 'Abre o processo ou a OS do serviço pedido.', body: approveRequestSchema },
  'POST /requests/:id/reject': { summary: 'Recusar solicitação', body: rejectRequestSchema },
  'POST /requests/:id/needs-info': { summary: 'Pedir mais informações ao cliente', body: needsInfoRequestSchema },
  'POST /requests/:id/cancel': { summary: 'Cancelar solicitação já aceita', description: 'Desconsidera a tarefa da solicitação com o mesmo motivo (histórico e trilha de auditoria). Só se a tarefa não teve movimentação; tarefa já desconsiderada → 409.', body: cancelApprovedRequestSchema },
  'GET /requests/:requestId/comments': { summary: 'Conversa da solicitação' },
  'POST /requests/:requestId/comments': { summary: 'Escrever na conversa da solicitação', body: createRequestCommentSchema },
  'DELETE /request-comments/:id': { summary: 'Apagar mensagem da solicitação' },

  'POST /tasks/:taskId/protocols': { summary: 'Registrar protocolo na tarefa', description: 'Guia, recibo ou comprovante entregue ao cliente, a partir de um anexo da tarefa.', body: createProtocolSchema },
  'GET /tasks/:taskId/protocols': { summary: 'Protocolos da tarefa' },
  'GET /protocols/summary': { summary: 'Resumo dos protocolos: vistos, baixados, pendentes' },
  'GET /protocols/unpaid/summary': { summary: 'Resumo das guias não pagas' },
  'GET /protocols/unpaid': { summary: 'Guias não pagas', querystring: unpaidGuidesQuerySchema },
  'GET /protocols': { summary: 'Listar protocolos', querystring: listProtocolsQuerySchema },
  'GET /protocols/:id': { summary: 'Detalhe do protocolo' },
  'POST /protocols/:id/replace': { summary: 'Trocar o arquivo do protocolo', description: 'Avisa o cliente ("Documento atualizado") no sino e pelos canais ligados.', upload: {} },
  'PATCH /protocols/:id/payment': { summary: 'Atualizar pagamento da guia', description: 'Corrige o valor ou o vencimento. Se algo mudou de fato, avisa o cliente ("Documento atualizado") no sino e pelos canais ligados.', body: updateProtocolPaymentSchema },
  'POST /protocols/:id/cancel': { summary: 'Cancelar protocolo', body: cancelProtocolSchema },
  'GET /protocols/:id/receipt': { summary: 'Recibo do protocolo em PDF' },
}
