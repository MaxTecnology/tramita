import type { RouteDocs } from '@/api-docs/types'
import { changePasswordSchema, loginBodySchema, enterOfficeSchema, appLoginSchema, appEnterOfficeSchema, appPushSchema, appRefreshSchema, appVersionQuerySchema, logoutBodySchema, refreshBodySchema, updateProfileSchema } from '@/modules/auth/auth.schema'
import { changePlanSchema, createOrgByMasterSchema, registerOrgSchema, updateOrgSchema } from '@/modules/organizations/organizations.schema'
import { createPlanSchema, updatePlanSchema } from '@/modules/plans/plans.schema'
import { createUserSchema, listUsersQuerySchema, updateMyProfileSchema, updateUserSchema, userOptionsQuerySchema } from '@/modules/users/users.schema'
import { portfolioQuerySchema, transferSchema } from '@/modules/users/responsibility-transfer.schema'
import { createClientUserSchema, updateClientUserSchema } from '@/modules/client-users/client-users.schema'
import { inviteAudienceSchema } from '@/modules/client-users/invite-runs.schema'
import { forgotPasswordSchema, inspectLinkSchema, usePasswordLinkSchema } from '@/modules/password-links/password-links.schema'
import { updateSlaPreferenceSchema } from '@/modules/sla/sla.schema'

// Login, accounts, the office subscription and the AutoHubs master panel
export const ACCESS_DOCS: RouteDocs = {
  'POST /auth/login': { summary: 'Entrar com e-mail e senha', description: 'Devolve `accessToken` (15 min) e `refreshToken`. Depois de 10 tentativas erradas (configurável) numa janela de 15 minutos, a conta fica bloqueada até a janela acabar. Aceita 30 logins por minuto do mesmo endereço IP (configurável). Com `chooseOffice: true`, se o mesmo e-mail e senha abrirem mais de um acesso, a resposta traz `{ choiceToken, accounts: [{ id, role, orgName }] }` no lugar da sessão.', body: loginBodySchema },
  'POST /auth/login/office': { summary: 'Entrar na contabilidade escolhida', description: 'Pública. Troca o `choiceToken` do login pela sessão do acesso escolhido em `accounts`. O código vale 5 minutos e uma única vez; 401 se venceu, já foi usado ou o acesso mudou nesse meio-tempo.', body: enterOfficeSchema },
  'POST /auth/app/login': { summary: 'Entrar pelo aplicativo do cliente', description: 'Pública, só para clientes (403 para a equipe do escritório). Mesmos limites de tentativas do login. Abre a sessão do celular, que vale 90 dias a partir do último uso. Se o e-mail e a senha abrirem mais de uma contabilidade, a resposta traz `{ choiceToken, accounts }` no lugar da sessão.', body: appLoginSchema },
  'POST /auth/app/login/office': { summary: 'Entrar na contabilidade escolhida, pelo aplicativo', description: 'Pública. Troca o `choiceToken` pela sessão do celular naquela contabilidade. O código vale 5 minutos e uma única vez.', body: appEnterOfficeSchema },
  'POST /auth/app/refresh': { summary: 'Renovar a sessão do aplicativo', description: 'Devolve um novo `accessToken` e um novo `refreshToken`: o aplicativo guarda o novo no lugar do anterior. O anterior ainda serve enquanto o novo não for usado (resposta perdida no caminho). Um token já substituído que reaparece encerra a sessão. 401: entrar de novo.', body: appRefreshSchema },
  'POST /auth/app/logout': { summary: 'Sair do aplicativo', description: 'Encerra só a sessão daquele celular naquela contabilidade.', body: logoutBodySchema },
  'PUT /auth/app/push': { summary: 'Ligar ou desligar as notificações do celular', description: 'O aplicativo manda o token de notificação do aparelho e o `refreshToken` de todas as contabilidades abertas nele. Os avisos passam a ir só para essas sessões: qualquer outra com o mesmo token é desligada. `pushToken: null` desliga. 401 se nenhuma das sessões vale.', body: appPushSchema },
  'GET /auth/app/version': { summary: 'Conferir a versão do aplicativo', description: 'Pública. `{ supported, minimumVersion }`: se a versão instalada ainda serve. Mínimas em `APP_MIN_VERSION_IOS` e `APP_MIN_VERSION_ANDROID`; sem elas, toda versão serve.', querystring: appVersionQuerySchema },
  'POST /auth/refresh': { summary: 'Renovar a sessão', description: 'Troca o `refreshToken` por um novo par de tokens. Recusa a sessão de usuário desativado ou com papel alterado.', body: refreshBodySchema },
  'POST /auth/logout': { summary: 'Sair', description: 'Invalida o `refreshToken` informado.', body: logoutBodySchema },
  'POST /auth/change-password': { summary: 'Trocar a própria senha', description: 'Encerra as outras sessões do usuário; mantém a do `keepRefreshToken` (portal ou aplicativo). Depois de 10 tentativas com a senha atual errada (configurável) em 15 minutos, 429.', body: changePasswordSchema },
  'POST /auth/password/forgot': { summary: 'Esqueci minha senha', description: 'Sempre responde 202 com a mesma mensagem, exista o e-mail ou não. Se existir (equipe ou portal, ativo), envia por e-mail um link para criar nova senha, válido por 60 minutos (`RESET_LINK_TTL_MINUTES`). No máximo 3 pedidos por e-mail e endereço IP por hora, e 10 por e-mail (`PASSWORD_FORGOT_PER_EMAIL_IP_MAX`, `PASSWORD_FORGOT_PER_EMAIL_MAX`); um pedido novo não invalida o link de redefinição já enviado.', body: forgotPasswordSchema },
  'GET /auth/password/link-validity': { summary: 'Validade dos links de senha', description: 'Pública. Devolve `{ inviteHours, resetMinutes }`: por quanto tempo valem o convite (`INVITE_LINK_TTL_HOURS`, padrão 48) e o link de redefinição (`RESET_LINK_TTL_MINUTES`, padrão 60), para as telas informarem o prazo certo.' },
  'POST /auth/password/token/inspect': { summary: 'Conferir um link de senha', description: 'Devolve `kind` (`INVITE` ou `RESET`) e o primeiro nome da pessoa (vazio quando não é uma palavra de letras, como um link), para a página de criar senha. O token vai no corpo, nunca no caminho (logs e proxy guardam caminhos). 410 se o link expirou, já foi usado, foi trocado por um mais novo ou a pessoa foi desativada.', body: inspectLinkSchema },
  'POST /auth/password/token/renew': { summary: 'Receber um novo convite', description: 'Pública. Para quem abriu um convite vencido: manda um link novo ao e-mail cadastrado (só e-mail). Vale se o link era o último convite de uma pessoa ativa que ainda não criou a senha, no máximo uma vez por minuto. Resposta sempre igual (202), exista o link ou não.', body: inspectLinkSchema },
  'POST /auth/password/token': { summary: 'Criar a senha pelo link', description: 'Grava a senha (8 caracteres ou mais, até 72 bytes, com letra, número e caractere especial), encerra as sessões antigas e devolve uma sessão nova, como o login. O link vale uma única vez; 410 se não vale mais.', body: usePasswordLinkSchema },
  'GET /auth/me': { summary: 'Perfil de quem está logado' },
  'PATCH /auth/me': { summary: 'Atualizar o próprio perfil', description: 'Campo não enviado não muda. `phone` vazio ou `null` apaga o telefone; preenchido, é gravado só com números e o 55 na frente, e 400 se não for um telefone brasileiro.', body: updateProfileSchema },

  'GET /master/plans': { summary: 'Listar planos' },
  'POST /master/plans': { summary: 'Criar plano', body: createPlanSchema },
  'PATCH /master/plans/:id': { summary: 'Alterar plano', body: updatePlanSchema },
  'DELETE /master/plans/:id': { summary: 'Desativar plano', description: 'Exclusão lógica: escritórios no plano continuam nele.' },
  'GET /master/organizations': { summary: 'Listar escritórios' },
  'GET /master/organizations/:id': { summary: 'Detalhe do escritório', description: 'Assinatura, plano, uso e usuários.' },
  'PATCH /master/organizations/:id': { summary: 'Alterar escritório', description: 'Plano (mesmo limite de clientes e mesma regra de cobrança da troca feita pelo escritório), situação da assinatura e vencimento do acordo direto.', body: updateOrgSchema },
  'POST /master/organizations': { summary: 'Cadastrar escritório pelo painel master', description: '`access: "invite"` (padrão) envia ao administrador um convite para criar a senha, depois de tudo salvo (cobrança inclusive), e devolve `invite: { email, whatsapp }`. `access: "password"` gera uma senha provisória devolvida uma única vez em `temporaryPassword`.', body: createOrgByMasterSchema },
  'POST /master/organizations/:orgId/users/:userId/reset-password': { summary: 'Gerar senha provisória para usuário de um escritório' },
  'GET /master/revenue': { summary: 'Receita e assinaturas da AutoHubs' },

  'GET /organizations/plans': { summary: 'Planos à venda (página pública de cadastro)' },
  'GET /organizations/signup-status': { summary: 'Se o cadastro público está aberto' },
  'POST /organizations/register': { summary: 'Cadastrar escritório (autoatendimento)', description: 'Cria o escritório, o administrador e a assinatura no Asaas. Pode estar fechado (veja GET /organizations/signup-status).', body: registerOrgSchema },
  'GET /org/subscription': { summary: 'Assinatura do escritório' },
  'POST /org/subscription/change-plan': { summary: 'Trocar de plano', description: 'Recusa (422) um plano que não comporta os clientes ativos. Por acordo direto, só a AutoHubs troca (403). O plano vale na hora; no Asaas, a cobrança deste mês não muda e as dos meses seguintes, mesmo já emitidas, passam para o valor novo. A AutoHubs recebe um e-mail. Sem a fila (503), nada muda. Se o Asaas não confirma (502), o plano continua o mesmo e o valor anterior é restaurado. Até 10 trocas por hora.', body: changePlanSchema },
  'GET /org/logo': { summary: 'Nome e logo do escritório', description: 'Como os clientes veem o escritório no portal: `{ name, logoUrl }`. `logoUrl` é um link temporário, ou nulo sem logo.' },
  'POST /org/logo': { summary: 'Enviar o logo do escritório', description: 'Substitui o anterior. Aparece no portal dos clientes no lugar do nome.', upload: { file: 'PNG, JPG ou WebP de até 1 MB.' } },
  'DELETE /org/logo': { summary: 'Remover o logo do escritório', description: 'O portal volta a mostrar o nome.' },

  'POST /webhooks/asaas': { summary: 'Eventos de cobrança do Asaas', description: 'Chamado pelo Asaas com o token no header `asaas-access-token`. Atualiza a situação da assinatura; o mesmo evento repetido é ignorado.' },

  'GET /users/me': { summary: 'Meu usuário', description: 'Papel, departamentos e o que posso ver. Serve a equipe e o cliente do portal.' },
  'PATCH /users/me': { summary: 'Atualizar meu usuário', body: updateMyProfileSchema },
  'GET /users/options': { summary: 'Pessoas para escolher como responsável', description: 'Nome e departamentos de cada pessoa ativa da equipe.', querystring: userOptionsQuerySchema },
  'GET /users': { summary: 'Listar a equipe', description: 'Ativos por padrão; `status=inactive` lista os desativados (para reativar).', querystring: listUsersQuerySchema },
  'POST /users': { summary: 'Cadastrar pessoa da equipe', description: '`access: "invite"` (padrão) envia um convite com link para a pessoa criar a senha (e-mail, e WhatsApp se o escritório usa e ela tem telefone; vale 48 horas) e devolve em `invite` por quais canais saiu. `access: "password"` gera uma senha provisória que volta uma única vez em `temporaryPassword`. Telefone inválido → 400.', body: createUserSchema },
  'POST /users/:id/invite': { summary: 'Reenviar convite', description: 'Envia um novo link para criar a senha; o anterior deixa de valer. Devolve por quais canais saiu (`{ email, whatsapp }`). 404 fora do escritório; 409 se a pessoa já criou a senha; 429 se reenviado há menos de 1 minuto.' },
  'POST /users/:id/reactivate': { summary: 'Reativar pessoa desativada', description: 'Volta com os mesmos departamentos. 409 se já estiver ativa.' },
  'PATCH /users/:id': { summary: 'Alterar pessoa da equipe', description: 'Mudar papel ou desativar encerra as sessões dela.', body: updateUserSchema },
  'DELETE /users/:id': { summary: 'Remover pessoa da equipe' },
  'POST /users/:id/reset-password': { summary: 'Gerar senha provisória' },
  'GET /users/:id/portfolio': { summary: 'Carteira da pessoa', description: 'Clientes, tarefas e recorrências pelas quais ela responde — usado antes de transferir.', querystring: portfolioQuerySchema },
  'POST /users/:id/transfer': { summary: 'Transferir responsabilidades para outra pessoa', body: transferSchema },

  'GET /client-users': { summary: 'Listar usuários do portal' },
  'GET /client-users/:id': { summary: 'Detalhe do usuário do portal' },
  'POST /client-users': { summary: 'Cadastrar usuário do portal', description: 'Pessoa do cliente que acompanha os processos; os acessos são por cliente e departamento. Sem `password`, a pessoa recebe um convite para criar a senha (e-mail, e WhatsApp se o escritório usa e ela tem telefone; vale 48 horas) e a resposta traz `invite` com os canais. Se só acompanha clientes desativados, o convite espera a reativação e a resposta vem sem `invite`.', body: createClientUserSchema },
  'POST /client-users/invites/runs': { summary: 'Enviar convites em lote', description: 'Cria um envio com quem nunca recebeu convite (ativos, sem senha, com algum cliente ativo): todos, os de uma importação (`importId`) ou os dos clientes em `clientIds`. Com um envio já aberto, acrescenta os novos ao fim dele. O envio segue sozinho em dias úteis, das 9h às 18h de Brasília, até o teto diário do escritório (500). Responde `{ created, added, run }`: 201 quando cria, 200 quando acrescenta ou não há ninguém (`added` 0). 404 se a importação ou algum cliente não é do escritório; 503 com o Redis fora do ar.', body: inviteAudienceSchema },
  'POST /client-users/invites/runs/preview': { summary: 'Prévia do envio de convites', description: 'Com o mesmo corpo do envio, diz quantos contatos entrariam (`people`) e quando começa e termina para eles (`startsAt`, `endsAt`; nulos se não há ninguém ou se o envio aberto está pausado, `paused`). Não envia nem grava nada.', body: inviteAudienceSchema },
  'GET /client-users/invites/runs/current': { summary: 'Andamento do envio de convites', description: 'Responde `{ run }`: o envio aberto ou, por 7 dias, o último que terminou; `null` se não há. Traz totais, `waitingNextWindow` (quando saem os próximos, se nenhum pode sair agora), `heldUntil` (o e-mail e o WhatsApp falharam para vários seguidos: hora da nova tentativa), `estimatedEnd` e `failures` (quem não recebeu após 3 tentativas em dias diferentes).' },
  'POST /client-users/invites/runs/:id/pause': { summary: 'Pausar o envio de convites', description: '409 se não está em andamento.' },
  'POST /client-users/invites/runs/:id/resume': { summary: 'Continuar o envio de convites', description: '409 se não está pausado.' },
  'POST /client-users/invites/runs/:id/cancel': { summary: 'Cancelar o envio de convites', description: 'Quem já recebeu continua com o convite. 409 se já terminou.' },
  'POST /client-users/:id/invite': { summary: 'Reenviar convite do portal', description: 'Envia um novo link para criar a senha; o anterior deixa de valer. 404 fora do escritório ou desativado; 409 se a pessoa já criou a senha ou só acompanha clientes desativados; 429 se reenviado há menos de 1 minuto.' },
  'PATCH /client-users/:id': { summary: 'Alterar usuário do portal', body: updateClientUserSchema },
  'DELETE /client-users/:id': { summary: 'Remover usuário do portal' },

  'GET /sla/config': { summary: 'Regras de alerta de prazo do escritório' },
  'GET /sla/custom-sound-url': { summary: 'Link do som de alerta personalizado' },
  'GET /sla/preferences': { summary: 'Minhas preferências de alerta de prazo' },
  'PATCH /sla/preferences': { summary: 'Alterar minhas preferências de alerta', body: updateSlaPreferenceSchema },
}
