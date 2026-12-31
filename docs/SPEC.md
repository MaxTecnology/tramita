# API Spec — Tramita

## Base URL

Rotas na raiz da API, sem prefixo de versão: produção `https://api.tramita.autohubs.com.br`,
local `http://localhost:3000`.

## Documentação da API (2026-11-17)

- **Referência interativa (Scalar):** `GET /reference/` — opt-in: só com `API_DOCS_ENABLED=true` **e**
  `NODE_ENV !== 'production'` (senão a rota não existe, 404). Lista só o servidor local, para o "Try it"
  nunca chamar produção. A página roda sem o CSP do helmet (script inline do Scalar);
  todas as outras rotas mantêm o CSP.
- **Fonte:** `@fastify/swagger` coleta todas as rotas; resumo, descrição, body e query vêm do catálogo
  `apps/api/src/api-docs/` (chave `"MÉTODO /caminho/:param"`), usando os mesmos schemas Zod que os
  handlers validam. As rotas não recebem `schema` do Fastify: a validação continua no `safeParse` de
  cada handler (respostas 400 `{ message }` inalteradas).
- **Rota nova sem documentação quebra o teste** `src/plugins/openapi.test.ts` (toda operação precisa de
  entrada no catálogo; entrada sem rota também falha).
- **Arquivos gerados:** `pnpm --filter api docs:api` escreve `docs/api/openapi.json` e `docs/api/llms.md`
  (Markdown para agentes de IA). "Quem pode" (`x-roles` + linha na descrição) vem do probe de
  `pnpm --filter api audit:routes` — rodar o audit antes; sem o probe, ou com rota fora dele, o gerador
  falha. Papel checado dentro do service (o probe não enxerga, o body falha antes) é declarado no
  catálogo (`roles`), ex.: `POST /tasks/:id/release` → Admin, Gerente. O arquivo gerado tem `servers`
  fixos (produção + local), não depende de quem gerou.
- Schemas no dialeto do OpenAPI 3.1 (JSON Schema; `zod-to-json-schema` com `jsonSchema7`).
- Tags por primeiro segmento do caminho; segurança: `bearerAuth` em tudo, exceto as públicas
  (`[]`), o webhook (`asaas-access-token`) e os streams SSE (`?ticket=`).
- Ocultas do spec: `/reference`, preflight `OPTIONS` e o curinga `*`; a duplicata `/x/` de rotas `'/'`
  com prefixo é normalizada para `/x`.

---

## Regras transversais (2026-11-12)

- **Uploads** (anexos, entregas, substituir protocolo, comprovante, uploads do portal): um único arquivo
  por requisição, campos de texto **antes** do arquivo, limite 20MB (413 em pt-BR). O tipo é decidido
  pela **extensão** numa lista permitida — PDF, JPG/JPEG, PNG, GIF, WEBP, DOC/DOCX, XLS/XLSX, TXT, CSV,
  XML, OFX, ZIP — e nunca pelo `Content-Type` do navegador; fora da lista → 422. XML, Office e ZIP são
  gravados no B2 com `Content-Disposition: attachment` (baixam, não abrem no navegador).
- **Escopo do colaborador** (2026-11-13, `src/modules/staff-scope/`): o colaborador pertence a
  departamentos (`UserDepartment`). **ORG_ADMIN** vê tudo; **ORG_MANAGER** vê tudo dos clientes
  atendidos pelos departamentos dele; **ORG_MEMBER** vê a carteira (responsável pelo processo, pelo
  cliente, ou com tarefa atribuída) **+** o mesmo que o gerente quando `seesDepartmentWork` está ligado
  (padrão). Vale para processos, tarefas, solicitações (e comentários), fila do robô, protocolos, guias,
  dashboard, contador de pendentes e SSE. Fora do escopo → **404**. Visível mas não é do colaborador
  (tarefa de colega vista pelo departamento) → só ver e comentar; mexer → **403** `Assuma a tarefa para
  alterá-la`. Listas aceitam `?scope=mine|department|all` (+ `departmentId`); sem `scope`: `department`
  para a equipe, `all` para o admin; `all` só vale para o admin.
- **Responsável** por cliente/departamento precisa pertencer ao departamento (admin isento); tirar alguém
  de um departamento onde é responsável → 409.
- **Rate limit** global por IP: `RATE_LIMIT_MAX` requisições/minuto (padrão 100).

## Operação (2026-12-19)

- **`GET /health`** (público): processo vivo → 200 `{ status: 'ok' }`. É o healthcheck do Docker.
- **`GET /health/ready`** (público, para o monitor externo): confere banco (`SELECT 1`), Redis (`PING`) e o
  batimento do worker (chave `worker:heartbeat`, gravada a cada 30 s com validade de 120 s), cada um com
  teto de 2 s. Tudo certo → 200 `{ status: 'ok', checks }`; algo caído → 503 `{ status: 'fail', checks }`,
  com `checks.database|redis|worker` = `ok` | `falhou` | `parado`.
- **Desligamento (SIGTERM/SIGINT):** a API para de aceitar conexões e espera até 10 s as requisições em
  andamento; o worker espera até 25 s os jobs em andamento. Depois fecham Redis e Prisma. Sai com 0 se
  tudo fechou a tempo e com 1 se estourou o prazo; um segundo sinal durante o desligamento é ignorado.
- **Subida:** variáveis obrigatórias faltando com `NODE_ENV=production` → o processo não sobe e loga só os
  nomes (`api`: `DATABASE_URL`, `REDIS_URL`, `JWT_PRIVATE_KEY`, `JWT_PUBLIC_KEY`; `worker`: `DATABASE_URL`,
  `REDIS_URL`). B2, Resend e Asaas faltando viram aviso. Migrations rodam no entrypoint só com
  `RUN_MIGRATIONS=true` (padrão; o worker sobe com `false`).
- **Filas:** jobs concluídos saem do Redis após 1 dia e os falhos após 7. Aviso que não entra na fila
  (Redis fora) não derruba a requisição: fica em `pending_notices` e o worker o acha no banco. Chamadas externas
  (MaximizeBot, Asaas, Resend: 15 s; B2: 5 s para conectar, 60 s por requisição) têm timeout.

## Assumir tarefa e escopo (2026-11-13)

- `POST /tasks/:id/assume` `{ expectedAssigneeId: string | null }` — staff do departamento da tarefa
  (Membro com "ver colegas"); só se o responsável ainda for o esperado (409 `Essa tarefa já foi assumida
  por outra pessoa`); tarefa concluída → 409; histórico `assumed`; aviso `TASK_ASSUMED` ao anterior.
- `POST /tasks/assume-bulk` `{ fromUserId, departmentId? }` → `{ count }` — todas as abertas do colega
  nos meus departamentos; um aviso só.
- `PATCH /tasks/:id` com `assigneeId` por Membro: só para alguém do departamento da tarefa (400).
- `GET /tasks`, `GET /boards/:id`: cada tarefa traz `viewerCanEdit`.
- `GET /users/me`: `role`, `departments[]`, `seesDepartmentWork`. `POST/PATCH /users`: `departmentIds`
  (obrigatório para gerente/colaborador) e `seesDepartmentWork`. `GET /users/options?departmentId=`:
  `{ id, name, role, departmentIds }`.
- Solicitações: Membro aprova/recusa/pede informação dentro do escopo; quem aprova e pertence ao
  departamento recebe a tarefa.
- Leitor de documentos: upload e documentos não identificados só para admin e gerente.

## Autenticação

### POST `/auth/login`
Login unificado — role no JWT discrimina acesso (`MASTER`, `ORG_ADMIN`, `ORG_MANAGER`, `ORG_MEMBER`, `CLIENT`).

**Body:** `{ "email": "string", "password": "string", "chooseOffice"?: true }`

**Response:**
```json
{
  "accessToken": "string",
  "refreshToken": "string",
  "user": {
    "id": "string",
    "name": "string",
    "role": "string",
    "organizationId": "string | null"
  }
}
```

→ Usuário da equipe desativado (`isActive=false`) não entra (401, como credencial inválida).
→ Senha errada conta por conta (e-mail): depois de `RATE_LIMIT_LOGIN_MAX` falhas (padrão 10) em 15 min → 429 `'Muitas tentativas de login. Tente de novo em alguns minutos.'`; a tentativa é contada antes de conferir a senha (rajada não passa do limite) e só zera a contagem quem abre **todos** os acessos ativos daquele e-mail. Login certo que abre só parte deles também conta: quem controla um acesso poderia trocar a própria senha a cada palpite contra o outro escritório. Com senhas diferentes, cabem até 10 logins em 15 min. Criar a senha por link zera só quando o e-mail tem um único acesso. `/auth/login` e `/auth/login/office` têm limite próprio por IP, com ou sem token: `RATE_LIMIT_LOGIN_IP_MAX` por minuto (padrão 30). A busca do e-mail ignora maiúsculas, sem curingas (`src/lib/email-match.ts`). E-mail inexistente faz a mesma conferência de senha (sem pista de tempo). Os limites por IP/usuário do plugin ficam no Redis.

→ Mesmo e-mail e senha em mais de um acesso (cliente de dois escritórios, ou equipe de um e cliente de outro): com `chooseOffice: true` responde `{ choiceToken, accounts: [{ id, role, orgName }] }` no lugar da sessão, só com os acessos ativos cuja senha confere. Sem o campo (tela antiga aberta), entra no primeiro, equipe antes de cliente.

### POST `/auth/login/office` — `{ choiceToken, accountId }` (pública)
→ Mesma resposta do login. Código no Redis (`login-choice:`), 5 min, uso único. Fora da lista → 400 (o código continua valendo). Vencido, já usado, ou acesso desativado/com senha nova desde então → 401 `'A escolha expirou. Entre de novo com seu e-mail e senha.'`

### POST `/auth/refresh` — `{ "refreshToken": "string" }`
→ Equipe/Master: recarrega o usuário do banco — desativado → 401 (e as sessões dele caem); o novo access token sai com o papel e a organização **atuais** (um gerente rebaixado não mantém o papel antigo). CLIENT desativado → 401.
### POST `/auth/logout` — invalida refresh token no Redis
### PATCH `/auth/me` — `{ name?, phone? }`
Perfil de quem está logado (equipe, portal e aplicativo). Campo não enviado não muda. `phone` vazio ou `null` apaga o telefone; preenchido, é gravado como nos outros cadastros (só números, com 55) e 400 se não for um telefone brasileiro.

### POST `/auth/change-password` — `{ currentPassword, newPassword, keepRefreshToken? }`
→ Encerra as outras sessões da pessoa; mantém a do `keepRefreshToken` (do portal ou do aplicativo) quando ele é dela.
→ Senha atual errada: 400; depois de `RATE_LIMIT_LOGIN_MAX` tentativas da mesma pessoa em 15 min → 429.

### Sessão do aplicativo do cliente (2026-12-27) — `/auth/app/*`, públicas
Tabela `client_devices`: uma linha por celular e contabilidade. Fica no banco, não no Redis, e vale 90 dias a partir do último uso.
- `POST /auth/app/login` — `{ email, password, device: { platform: IOS|ANDROID, model, appVersion } }` → como o login, ou `{ choiceToken, accounts }` com mais de uma contabilidade. Só acessos de cliente; senha que só abre acesso da equipe → 403. Mesmos limites de tentativas do login.
- `POST /auth/app/login/office` — `{ choiceToken, accountId, device }`.
- `POST /auth/app/refresh` — `{ refreshToken, appVersion }` → `{ accessToken, refreshToken }`, sempre com um refresh token novo. O token é `<aparelho>.<número>.<assinatura>`; o banco guarda só os números. O número anterior vale enquanto o novo não for usado: até 60 s devolve o mesmo token (duas renovações juntas), depois devolve outro (resposta perdida). Qualquer número mais antigo encerra a sessão e recusa os access tokens já emitidos (cópia em uso). O aplicativo deve renovar uma vez por vez, guardar o token novo antes de usar, desistir de uma renovação em bem menos de 60 s e tratar 429 e 5xx como passageiros (só 401 leva ao login).
- `POST /auth/app/logout` — `{ refreshToken }` → 204; encerra só aquele celular naquela contabilidade.
- `PUT /auth/app/push` — `{ pushToken: "ExponentPushToken[…]" | null, refreshTokens }` → 204. Liga ou desliga os avisos do celular para as contabilidades abertas nele (até 20). Qualquer outra sessão com o mesmo `pushToken` é desligada: quem usava o celular antes não recebe mais. Só valem sessões de pessoa ativa, com a senha atual, e o token em vigor (o anterior, por até 60 s): renovar antes de chamar, e chamar a cada abertura do aplicativo. Nenhuma sessão válida → 401.
- `GET /auth/app/version?platform=&version=` → `{ supported, minimumVersion }` (`APP_MIN_VERSION_IOS`, `APP_MIN_VERSION_ANDROID`).
- Senha nova, troca de e-mail e desativação encerram na hora (`sessionVersion`). Trocar a `JWT_PRIVATE_KEY` também encerra a sessão de todos os celulares.
- Sessão encerrada ou vencida há mais de 90 dias é apagada pela rotina das 3h30.

**Regra de senha (2026-11-30)** — vale para toda senha nova (troca, link, senha definida pelo escritório, cadastro do escritório): mínimo 8 caracteres, com pelo menos uma letra, um número e um caractere especial (qualquer símbolo que não seja letra, número ou espaço); máximo 72 bytes (o bcrypt ignora o resto). A mensagem de erro diz a primeira regra que falta. As regras ficam num lugar só, `packages/shared/src/password-policy.js` (`@tramita/shared`, JavaScript puro com tipos, sem build): a API usa no schema Zod (`apps/api/src/lib/password-policy.ts`) e a web mostra as mesmas regras ao vivo (`apps/web/src/lib/password-policy.ts`). Senhas geradas pelo servidor sempre cumprem a regra.

### Links de senha (convite e redefinição) — públicos, rate limit por IP (`RATE_LIMIT_PASSWORD_MAX`, padrão 10/min)
Tabela `PasswordLink` (`kind` INVITE | RESET, de um `User` **ou** de um `ClientUser`). O token (32 bytes, base64url) só vai na mensagem; o banco guarda o sha256. Link: `${APP_URL}/senha?token=…`.
- Convite: 48h (`INVITE_LINK_TTL_HOURS`), por e-mail e também por WhatsApp quando o escritório tem WhatsApp ligado com token e a pessoa tem telefone. Redefinição: 60 min (`RESET_LINK_TTL_MINUTES`), só por e-mail.
- Convite novo apaga o convite aberto anterior (só a mensagem mais recente vale); redefinição **não** apaga a anterior (ninguém invalida o seu link pedindo de novo com o seu e-mail — elas expiram em 60 min). Uso único. Trocar o e-mail da pessoa fecha os links abertos, encerra as sessões e, se havia convite pendente, reenvia para o e-mail novo. Trocar a própria senha também fecha os links abertos. Definir a senha por outro caminho (redefinição pelo admin, senha digitada pelo escritório, link de outro tipo) apaga os links abertos da pessoa.
- "Nunca criou senha" = `passwordSetAt` vazio em `User`/`ClientUser` (2026-12-19). Todo caminho que grava uma senha de verdade preenche `passwordSetAt` (criação com senha digitada ou provisória, link, troca no perfil, redefinição pelo admin, senha definida pelo escritório); o convite cria com senha que ninguém conhece e deixa vazio. `invitePending` nas listas e o reenvio de convite usam essa coluna (o reenvio emite um convite novo mesmo se o antigo sumiu). `passwordChangedAt` registra a última troca.
- Falha de envio não desfaz o cadastro: é registrada no log e a resposta diz por quais canais saiu (`invite: { email, whatsapp }`); o escritório reenvia.

#### POST `/auth/password/forgot` — `{ email }` → sempre **202** `{ message }`, igual para e-mail existente ou não
→ Conta o pedido antes de responder — 3 por hora por e-mail+IP (`PASSWORD_FORGOT_PER_EMAIL_IP_MAX`) e 10 por hora por e-mail (`PASSWORD_FORGOT_PER_EMAIL_MAX`), chaves com o e-mail em hash; acima disso a resposta é a mesma e nada sai; a busca e o envio são feitos pelo **worker**, pela fila `password-reset-queue` (7 tentativas em cerca de uma hora, esperando 30s, 1, 2 e 4 min entre elas — cerca de 7,5 min; um reinício no meio não perde o e-mail; o tempo da resposta não revela se o e-mail existe). Envia um link de redefinição para cada `User`/`ClientUser` **ativo** com esse e-mail (sem diferenciar maiúsculas).
#### GET `/auth/password/link-validity` → `{ inviteHours, resetMinutes }`
→ Pública. Validade atual do convite e da redefinição (seguem `INVITE_LINK_TTL_HOURS` / `RESET_LINK_TTL_MINUTES`): as telas (formulários de convite, diálogo "Convite enviado", "Confira seu e-mail") mostram esse prazo em vez de texto fixo; sem resposta, mostram 48 horas / 60 minutos.
#### POST `/auth/password/token/inspect` — `{ token }` → `{ kind: 'INVITE'|'RESET', firstName }` (token no corpo, nunca no caminho: logs e proxy guardam caminhos)

#### POST `/auth/password/token/renew` — `{ token }` → sempre 202 com a mesma mensagem (pública, 2026-12-22)
→ Manda um convite novo, só por e-mail, ao endereço cadastrado, se o link era o último convite da pessoa e ela está ativa e sem senha. Nos demais casos (inclusive escritório com assinatura suspensa) nada é enviado e a resposta é igual. O link antigo só sai quando o novo é entregue. 1 por minuto por pessoa, mais o limite por IP. Fila `invite-renewal-queue`; o job guarda só o hash do token.

→ `firstName` e a saudação das mensagens de convite e redefinição usam só a primeira palavra do nome quando ela é feita de letras (hífen e apóstrofo aceitos, até 40); outra coisa (um link, por exemplo) → `firstName` vazio e a mensagem começa com "Olá!". (2026-12-22)
→ **410** `'Este link não vale mais: …'` se não existe, expirou, já foi usado, foi trocado por outro ou a pessoa foi desativada.
#### POST `/auth/password/token` — `{ token, password }` → mesma resposta do login
→ Senha fora da regra: 400 com a regra que falta. Link inválido: 410. Marca o link usado com `updateMany` guardado (dois envios ao mesmo tempo: só um passa), grava a senha só se a pessoa continua ativa (na mesma transação), apaga os outros links abertos da pessoa, encerra as sessões antigas, zera as tentativas de login e devolve uma sessão nova.

**Web:** `/senha?token=` (tira o token da barra de endereço ao abrir; olho para mostrar a senha, regras acendendo ao digitar, confirmação, "Este link não vale mais" com "Receber um novo link do convite" e "Já tenho senha e esqueci") e `/esqueci-senha` (link "Esqueci minha senha" no login).

**Web:** a sessão só é encerrada quando a API recusa a renovação (401/400); API fora do ar por um instante (deploy, rede, 5xx, 429) mantém a pessoa logada e as telas/streams tentam de novo.

**Sessões:** cada refresh token fica indexado por pessoa (`sessions:<id>` no Redis). Desativar alguém, mudar o papel de um usuário da equipe, trocar o e-mail, o admin redefinir a senha (equipe), ou o escritório desativar/trocar a senha de um usuário do portal encerra todas as sessões abertas dele. Na mesma gravação sobe `sessionVersion` (`User`/`ClientUser`); a sessão guarda o número com que foi aberta e o refresh recusa (401) se mudou, mesmo que o Redis tenha falhado (relê por ~300 ms antes, para outra aba não cair enquanto a pessoa troca a própria senha) (sessões anteriores a 2026-12-22 não têm o número e valem até vencer). Encerrar as sessões também grava `access-cutoff:<id>` no Redis (16 min), antes da mudança (Redis fora: erro e nada muda) e de novo depois: `verifyJWT` recusa (401) todo access token emitido antes desse instante, então o token em mãos para na hora em vez de valer até expirar (15 min). O token leva `iatMs` (ms, de antes da leitura da pessoa no banco, para uma mudança no meio do login ou do refresh já recusá-lo) para um login logo depois da troca, no mesmo segundo, não cair no corte; tokens antigos sem `iatMs` usam o `iat`. Quem troca a própria senha mantém a sessão atual: logo depois do 204 a web pede um access token novo com o refresh token mantido (e qualquer 401 de rota logada, `/auth/me` incluída, renova e repete uma vez). O tempo real (SSE) segue o mesmo corte: o ticket guarda a idade do token que o pediu e é recusado se as sessões acabaram depois; um stream aberto fecha na próxima conferência (até 1 min).

---

## Master — Painel AutoHubs

> Todas as rotas `/master/*` exigem `role: MASTER`

### Planos

#### GET `/master/plans` — lista todos os planos
#### POST `/master/plans`
```json
{
  "name": "Starter",
  "maxClients": 30,
  "priceMonthly": 197.00,
  "features": { "pdf": true, "sse": true, "attachments": true }
}
```
#### PATCH `/master/plans/:id`
#### DELETE `/master/plans/:id` — soft delete (isActive: false)

### Escritórios

#### GET `/master/organizations` — lista com status da assinatura e uso
#### GET `/master/organizations/:id` — detalhes + histórico de pagamentos + lista de usuários
#### PATCH `/master/organizations/:id` — alterar plano, suspender, reativar
→ Body: `{ planId?, subscriptionStatus?, manualNextDueDate?: 'AAAA-MM-DD' | null }`. `manualNextDueDate` só em escritório `billingMode: MANUAL` (422 `'Escritório cobrado pelo Asaas não tem vencimento manual'`). `planId` segue a regra de `POST /org/subscription/change-plan` (404, 409, 422, 502 e 503).
#### POST `/master/organizations` — cadastro manual pelo Master (sem passar pelo `/organizations/register` público)
```json
{
  "name": "string",
  "email": "string",
  "phone": "string?",
  "cnpj": "string?",
  "planId": "string",
  "adminName": "string",
  "createAsaasSubscription": false,
  "manualNextDueDate": "AAAA-MM-DD?"
}
```
→ Cria Organization (`subscriptionStatus: ACTIVE` direto, sem trial) + User (ORG_ADMIN)
→ Acesso do ORG_ADMIN (2026-12-18): `access: "invite"` (padrão) — convite por e-mail para criar a senha, enviado só depois de tudo salvo (cobrança inclusive), resposta com `invite: { email, whatsapp }`; `access: "password"` — senha **gerada pelo servidor**, devolvida em `temporaryPassword` só nesta resposta. Nunca definida no formulário.
→ `cnpj` só é obrigatório quando `createAsaasSubscription: true`; nesse caso cria Customer + Subscription no Asaas igual ao `/organizations/register` (com o mesmo rollback se a Asaas falhar)
→ `billingMode`: com assinatura no Asaas → `ASAAS`; sem → `MANUAL` (acerto direto com a AutoHubs; `manualNextDueDate` opcional, só lembrete no painel — nunca bloqueia). O webhook do Asaas só altera escritórios `ASAAS`. Lista e detalhe trazem `billingMode` e `manualNextDueDate`.

#### POST `/master/organizations/:orgId/users/:userId/reset-password` — redefine a senha de qualquer usuário da organização
→ Mesmo mecanismo de senha gerada do endpoint acima; retorna `{ id, name, email, temporaryPassword }`

#### GET `/master/revenue` — `{ mrr, mrrAsaas, mrrManual, totalOrgsAtivas, churn }` (MRR das orgs ACTIVE, separado por forma de cobrança)

---

## Escritórios — Cadastro Público

### GET `/organizations/signup-status` — `{ enabled: boolean }` (público)
→ `enabled` = `PUBLIC_SIGNUP_ENABLED === 'true'`. Desligado por padrão: a AutoHubs cadastra o escritório pelo Master e entrega o acesso; a tela `/register` mostra "Fale com a gente".

### POST `/organizations/register`
Cadastro de novo escritório (público — sem autenticação). Só com `PUBLIC_SIGNUP_ENABLED=true`; desligado → 404 `'Cadastro indisponível'`.
```json
{
  "name": "string",
  "cnpj": "string",
  "email": "string",
  "phone": "string?",
  "adminName": "string",
  "adminPassword": "string",
  "planId": "string"
}
```
→ Cria Organization + User (ORG_ADMIN) + Customer no Asaas + Subscription no Asaas
→ Sem trial público: `cnpj` obrigatório e `planId` precisa ser um plano ativo (`"trial"` → 400/404). Escritório cortesia ou com cobrança fora do Asaas é criado pelo Master (`POST /master/organizations`)
→ 201 `{ organization, user: { id, name, email, role } }` — nunca devolve o hash da senha

### GET `/organizations/plans` — lista planos disponíveis (público)

---

## Organização — Configurações

> Rotas `/org/*` exigem `role: ORG_ADMIN`

### GET `/org/settings` — dados da organização + plano atual + uso
### PATCH `/org/settings` — atualizar nome, email, telefone
### GET `/org/subscription` — situação, plano, `billingMode`, clientes ativos e histórico
### POST `/org/subscription/change-plan` — `{ "planId": "string" }`; grava `PLAN_CHANGED` no histórico (escolher o plano atual não grava). Clientes ativos acima do limite do plano novo → 422. Cobrado pelo Asaas: muda o valor da assinatura e o das cobranças pendentes já emitidas que vencem em meses seguintes (o Asaas emite até 40 dias antes); a deste mês não muda, e a diferença é combinada à parte. As cobranças já emitidas e o aviso à AutoHubs ficam com o worker (`plan-change-queue`, 5 tentativas); se uma cobrança não puder ser alterada, a troca vale e o e-mail pede para conferir. Sem a fila (Redis fora) → 503 e nada muda. Se o Asaas recusa ou não responde ao mudar a assinatura → 502, o plano não muda e o valor anterior é mandado de volta. Toda troca feita pelo escritório avisa por e-mail os usuários Master ativos. Assinatura cancelada → 409. Até 10 trocas por hora por escritório. Acordo direto (`billingMode = MANUAL`): 403, só o Master troca, em `PATCH /master/organizations/:id` com `planId` (mesmo limite, histórico e regra de cobrança)
### GET `/org/logo` _(ORG_ADMIN)_ — `{ name, logoUrl }` — como o portal mostra o escritório; `logoUrl` é link temporário ou nulo
### POST `/org/logo` _(ORG_ADMIN)_ — multipart, PNG, JPG ou WebP até 1 MB; troca o anterior (o arquivo antigo é apagado depois de salvar o novo)
### DELETE `/org/logo` _(ORG_ADMIN)_ — o portal volta a mostrar o nome

---

## Usuários Internos

### GET `/users` _(ORG_ADMIN)_ — lista usuários da org (ativos); `?status=inactive` lista os desativados
### POST `/users` _(ORG_ADMIN)_
```json
{ "name": "string", "email": "string", "role": "ORG_MANAGER|ORG_MEMBER", "phone": "string?", "departmentIds": ["string"], "seesDepartmentWork": true, "access": "invite|password" }
```
→ `access: "invite"` (padrão, 2026-11-30): a pessoa é criada com uma senha que ninguém conhece e recebe o convite (ver **Links de senha**); resposta traz `invitePending: true` e `invite: { email, whatsapp }`. `access: "password"`: o servidor gera a senha temporária e devolve `temporaryPassword` só nesta resposta. Senha enviada no corpo é ignorada.
→ `GET /users` traz `invitePending` (convite ainda não usado).
→ `phone` é gravado como o WhatsApp espera (`5582999991234`); número inválido → 400 `'Telefone inválido: …'`. Vale também no `PATCH`; um número antigo fora do padrão fica como está até ser trocado.
### POST `/users/:id/invite` _(ORG_ADMIN)_ — reenvia o convite (Gerente/Colaborador ativo da própria org; 404 fora disso; 409 se a pessoa já criou a senha; 429 se reenviado há menos de 1 min) → `{ email, whatsapp }`
### POST `/users/:id/reactivate` _(ORG_ADMIN)_ — reativa Gerente/Colaborador desativado da própria org, com os departamentos que tinha; 409 `'Usuário já está ativo'`
### PATCH `/users/:id` _(ORG_ADMIN)_
### DELETE `/users/:id` _(ORG_ADMIN)_ — soft delete
### POST `/users/:id/reset-password` _(ORG_ADMIN)_ — redefine a senha de `ORG_MANAGER`/`ORG_MEMBER` da própria org
→ Senha gerada pelo servidor, retorna `{ id, name, email, temporaryPassword }` em texto puro só nesta resposta; apaga links de convite/redefinição abertos da pessoa
→ Não permite redefinir senha de outro `ORG_ADMIN` (escopado por `role` no backend, não só escondido na UI)

---

## Clientes Finais

### GET `/clients` _(ORG_ADMIN | ORG_MANAGER | ORG_MEMBER)_
### POST `/clients` _(ORG_ADMIN | ORG_MANAGER)_
```json
{
  "name": "string", "clientType": "PF | PJ", "cnpj": "string?", "cpf": "string?",
  "codigo": "string?",
  "whatsapp": "string?", "phone": "string?", "notes": "string?",
  "cep": "string?", "estado": "UF", "ibgeCityCode": 2800308, "bairro": "string?",
  "logradouro": "string?", "numero": "string?", "complemento": "string?",
  "clientUsers": [
    { "existingId": "string", "departmentIds": ["string"] },
    { "name": "string", "email": "string", "password": "string", "departmentIds": ["string"] }
  ]
}
```
→ `codigo` é um identificador curto opcional que o escritório escolhe pra localizar o cliente rapidamente (ex.: código do sistema de gestão interno); aparece na listagem/busca de clientes e é usado como prefixo do título do board quando uma Solicitação é aprovada com `NEW_BOARD` (`"<codigo> - <nome> — <template>"`)
→ Middleware `checkPlanLimit` valida `clientsCount < plan.maxClients` antes de criar
→ **Estado e cidade obrigatórios para PF e PJ (2026-11-17):** `estado` só aceita as 27 UFs (400 `'Informe o estado do cliente'` / `'Estado inválido'`); `ibgeCityCode` é o código IBGE da cidade (400 `'Informe a cidade do cliente'`, `'Cidade não encontrada'`, `'A cidade não pertence ao estado informado'`). `cidade` não vem do corpo: o servidor grava o nome da tabela do IBGE. PJ continua exigindo `cep`, `bairro`, `logradouro`, `numero`. Cliente cadastrado antes fica com `ibgeCityCode: null` até ser editado — editar exige escolher a cidade (sem migração de dados). Listagens devolvem `ibgeCityCode`
→ `email`/`password` não existem mais direto no `Client` — o login do portal é do `ClientUser`, não da empresa. `clientUsers` é obrigatório (mínimo 1 item), cada item vincula um `ClientUser` existente (`existingId`) ou cria um novo (`name`/`email`/`password`), sempre com `departmentIds` (mínimo 1) definindo o escopo de acesso daquele usuário àquele cliente

### PATCH `/clients/:id` — mesmo payload, todos os campos opcionais; `clientUsers` quando enviado substitui os vínculos existentes
### DELETE `/clients/:id` — soft delete (não conta no limite ao desativar). A resposta traz `openTasks`: tarefas do cliente que continuam abertas

### POST `/clients/:id/reactivate` _(ORG_ADMIN | ORG_MANAGER)_ — volta o cliente desativado a ativo. Passa pelo `checkPlanLimit` como um cadastro novo (422 `'Limite de clientes atingido (máximo: N)'`); cliente ativo ou de outro escritório → 404 `'Cliente não encontrado'`. Departamento com responsável desativado → 409 nomeando o departamento (troque no cadastro e reative); código/CPF/CNPJ tomado por outro cliente ativo → 409 com a mensagem de duplicidade. Cliente desativado pode ser editado (`PATCH /clients/:id`).

### GET `/clients/:id/open-items` _(ORG_ADMIN | ORG_MANAGER)_ — `{ tasks, unpaidGuides, requests }`: tarefas abertas, guias não pagas e solicitações sem resposta. A tela mostra antes de desativar; não bloqueia

**Cliente desativado: nada mais sai (2026-12-29).** Nenhum aviso (sino, push, e-mail, WhatsApp): `clientUsersFor` e `resolveClientRecipients` não acham ninguém, e o push já na fila é conferido na hora de sair. O que chegaria ao cliente responde 409 `'Cliente desativado. Reative para enviar.'` (`clients/client-active.ts`): entrega e protocolo, troca de arquivo ou valor de guia, anexo em tarefa visível, pedido ou recusa de documento, comentário que não é interno, aprovação, "precisa de mais informação", aprovar solicitação, tarefa nova e tornar visível uma tarefa interna. Continuam: concluir, desconsiderar, cancelar documento, aceitar documento, encerrar aprovação, recusar solicitação, nota interna e tudo em tarefa interna. O robô não sugere tarefa e grava o motivo. `GET /tasks/:id/actions` traz `clientDeactivated`. O **convite ao portal** segue a regra: quem só acompanha empresas desativadas fica com o convite pendente (a resposta vem sem `invite`), o reenvio responde o mesmo 409 e `POST /clients/:id/reactivate` envia os que esperavam. O que a própria pessoa pede (novo link do convite, redefinir senha) continua saindo. **Fotos (2026-12-29):** JPEG, PNG e WebP são guardados sem localização, aparelho e comentários (`lib/image-metadata.ts`), sem recomprimir; só a rotação fica. Imagem que não dá para ler, ou com mais de 20 mil blocos, é guardada como veio e fica no log.

**Portal de cliente desativado (só consulta, 2026-12-29):** quem já tinha acesso continua lendo o histórico da empresa (documentos, conversas, solicitações, processos, arquivos) e não muda nada nela. São dois escopos em `client-access.ts`: `getClientAccessScope` (só empresas ativas) é o padrão e vale em **toda rota que grava**, que responde 404; `getClientReadScope` inclui as desativadas e só entra em rota que lê. `GET /portal/clients` devolve `closed: true` nelas, por último; `GET /portal/home` vem sem nada a fazer, `clientCanChange` é `false` e `GET /portal/services` responde 404. Ver e baixar um documento continua registrado no protocolo. Pessoa desativada não entra nem lê; para fechar também o histórico, desative a pessoa ou retire o acesso dela à empresa. `closed-company.test.ts` percorre todas as rotas abertas ao cliente: rota nova precisa entrar lá como leitura ou gravação. Reativar volta tudo ao normal. As recorrências voltam a gerar a partir do mês atual; as do período desativado não são geradas.

### GET `/clients/lookup-cnpj/:cnpj` _(ORG_ADMIN | ORG_MANAGER)_ — razão social + endereço, estado (UF) e cidade (`ibgeCityCode`) pra preencher o formulário de cadastro
→ Proxied pelo backend (`src/lib/cnpj-lookup.ts`): **BrasilAPI** primeiro (traz o código IBGE); **CNPJ.ws** (3 req/min por IP, instável) só se a BrasilAPI falhar por 5xx, 429, timeout (8 s) ou resposta inválida. 404 da BrasilAPI = `'CNPJ não encontrado'` sem consultar a reserva
→ A cidade é casada com a tabela de municípios (por código, ou por nome + UF quando a reserva não traz o código); não reconhecida → `ibgeCityCode: null` (a tela pede a cidade)
→ As duas fora → 502 `'Serviço de consulta de CNPJ indisponível no momento. Tente de novo ou preencha os dados à mão.'`
→ Respostas externas validadas com Zod (payload estranho da BrasilAPI → reserva; da reserva → 502); sem redirect, corpo até 200 KB; log `warn` com o motivo de cada serviço (nunca o CNPJ)
→ **Cache Redis** por CNPJ (`cnpj-lookup:<dígitos>`): resultado 6 h, "não encontrado" 10 min; indisponível nunca é guardado; Redis fora → consulta sem cache
→ **Limite próprio:** `RATE_LIMIT_CNPJ_MAX` por pessoa por minuto (padrão 10) — protege a cota do IP do servidor nos serviços externos
→ CNPJ.ws respondeu 429 → fica 60 s sem ser consultado (chave Redis `cnpj-lookup:cnpjws-paused`); nesse intervalo, BrasilAPI fora = 502 direto. Código IBGE desconhecido da tabela → tenta casar a cidade por nome + UF

### GET `/municipalities?uf=SE` _(ORG_ADMIN | ORG_MANAGER | ORG_MEMBER)_ — `[{ ibgeCode, name }]` em ordem alfabética
→ Tabela global `municipalities` (5.571 do IBGE), carregada pela migration a partir de `apps/api/prisma/data/municipios-ibge.json` (`scripts/municipalities/fetch-ibge.mjs` atualiza o JSON; nova migration com upsert se o IBGE mudar). Nenhuma chamada ao IBGE em runtime. UF inválida → 400 `'Estado inválido'`

### GET `/clients/search-users` _(ORG_ADMIN | ORG_MANAGER)_ — `?q=` busca `ClientUser` da org por nome/email, pra reaproveitar um usuário já cadastrado ao vincular a um novo cliente
### GET `/clients/:id/users` _(ORG_ADMIN | ORG_MANAGER)_ — lista os `ClientUser` vinculados àquele cliente, com os departamentos de acesso de cada um

### Importação de clientes por planilha (2026-12-19) _(ORG_ADMIN | ORG_MANAGER)_

Fluxo: modelo do escritório → prévia (nada gravado em `clients`) → confirmar → worker cria um cliente por linha. Tabelas `client_imports` (cabeçalho, status `PREVIEW → QUEUED → RUNNING → DONE | FAILED`, totais) e `client_import_rows` (`READY | SKIPPED | ERROR | CREATED`, `data` normalizado, `original` como enviado, `problems`). Rate limit por escritório, por hora, multiplicado por `RATE_LIMIT_IMPORT_FACTOR`; com o Redis fora do ar estas rotas (e as da importação de tarefas e o convite em lote) recusam com 503 `'O sistema está ocupado agora. Tente de novo em instantes.'` em vez de passar sem limite (as demais rotas continuam passando). Upload em todas as rotas multipart: 1 arquivo, até 10 campos, 64 KB por campo; mais campos → 413 `'Envie um arquivo por vez, só com os campos da tela.'` (um segundo arquivo é ignorado sem ser lido).

- **GET `/clients/import/template`** (30/h) — `.xlsx` gerado: aba Clientes (17 colunas base + uma `"<Departamento>: responsável"` por departamento com alguém que pode responder + 3 do contato), Instruções, Listas (oculta, `"Nome (e-mail)"` de admins ativos e membros ativos do departamento) e Meta (`veryHidden`: organizationId, versão `1`, id do departamento de cada coluna). Sem departamento com alguém → 409.
- **POST `/clients/import`** (multipart `file`, `.xlsx` ≤ 5 MB, 10/h, `checkSubscription`) → 201 `ImportView`. Defesas: zip inspecionado antes de abrir (50 MB descompactado, 20 MB por aba, 200 entradas, razão 100:1 acima de 1 MB, inflate real; sem macros nem vínculos externos), leitura num worker isolado (20 s, 256 MB), ≤ 2.000 linhas e 60 colunas, células com fórmula/erro recusadas (nunca avaliadas). Célula acima de 500 caracteres (Observações: 2.000) é cortada no limite e vira erro `'<coluna>: texto acima de N caracteres'`; título de coluna acima de 500 → 422. CNPJ/CPF digitado como número recebe os zeros à esquerda pela coluna Tipo (PJ → 14 dígitos, PF → 11; sem Tipo, pela quantidade). Nomes de departamento e de responsável vão para o modelo como texto (prefixo `'` em `= + - @ \t \r`, retirado na leitura). Meta de outro escritório/ausente ou versão antiga → 422; coluna faltando (base, contato ou de departamento listado na Meta) → 422 nomeando a coluna (ordem das colunas não importa). No máximo 2 leituras simultâneas por processo da API; a terceira → 503 "Muitas planilhas sendo lidas agora. Envie de novo em instantes." Regras por linha: obrigatórios, PJ com endereço completo, CNPJ/CPF válidos, cidade pela tabela do IBGE (sugere parecidas), responsável precisa poder responder pelo departamento, ao menos um departamento, e-mail do contato não pode ser da equipe nem de contato desativado; contato existente ativo é reaproveitado (aviso); mesmo e-mail em várias linhas = uma pessoa (vale o nome da primeira). Cliente ativo com o mesmo código/CNPJ/CPF → linha `SKIPPED` (só o aviso). Código/CNPJ/CPF repetidos dentro da planilha → erro em todas as linhas envolvidas.
- **GET `/clients/import`** — 50 mais recentes `{ id, fileName, status, createdAt, createdByName, totals }`.
- **GET `/clients/import/:id`** → `ImportView { id, fileName, status, createdAt, startedAt, finishedAt, totals{total,ready,skipped,error,created}, freeSlots, canConfirm, blockReason, problems[{rowNumber,column,message,level}] }`. `canConfirm` = PREVIEW, < 24 h, `ready > 0` e `ready ≤ freeSlots` (tudo ou nada). Em QUEUED/RUNNING (a tela consulta a cada 2 s e só mostra os totais) `problems` vem vazio, sem ler as linhas. Outra org → 404.
- **POST `/clients/import/:id/confirm`** (10/h) — reconfere vagas (422 com o motivo), `updateMany` guardado `PREVIEW → QUEUED` (409 `'Esta importação já foi confirmada ou a prévia venceu.'`), fila `client-import-queue` (jobId = importId, 3 tentativas, backoff exponencial 5 s); fila fora do ar → volta a PREVIEW e 503.
- **Worker** — uma transação por linha `READY` (`createClientInTx`, o mesmo núcleo do cadastro), contato **sem convite** (`passwordSetAt` nulo, sem link). Erro de regra/duplicidade → linha `ERROR` com a mensagem; limite do plano no meio → essa e as restantes `ERROR` "Limite do plano atingido: este cliente não foi importado." e status `DONE`; erro inesperado → BullMQ tenta de novo (linhas `CREATED` puladas); na última tentativa a linha que ainda falhar vira `ERROR` "Não foi possível importar esta linha. Envie-a de novo mais tarde." e as seguintes continuam. Assinatura suspensa, cancelada ou com carência vencida (a regra do `checkSubscription`), conferida no início e a cada 25 linhas → as linhas `READY` restantes `ERROR` `'Assinatura suspensa ou cancelada: este cliente não foi importado.'` e status `DONE`. Última tentativa falhou (ou o job travou além do permitido — `UnrecoverableError`) → `FAILED` com o que já foi criado e as linhas `READY` restantes `ERROR` "Importação interrompida: esta linha não foi importada." (numa transação). Toda escrita de linha exige `READY` e o fechamento `DONE` exige `RUNNING`: um job antigo que ainda rode depois do `FAILED` não cria cliente nem troca o status, e a passagem para `RUNNING` só vale de `QUEUED`/`RUNNING`. Dois jobs da mesma importação ao mesmo tempo (travado reentregue): a linha que o outro já tratou é pulada e quem chegar ao fim fecha `DONE`. Job de org diferente da importação ou importação fora de QUEUED/RUNNING → não grava nada.
- **GET `/clients/import/:id/errors.xlsx`** (30/h) — cabeçalhos enviados + coluna `Erro`, só linhas `ERROR`, toda célula texto (prefixo `'` em `= + - @ \t \r`, retirado de volta na leitura) e aba Meta (departamentos de hoje cujo cabeçalho está no arquivo): corrigido, volta pelo `POST /clients/import` como está. Sem linhas com erro → 404.
- **Retenção (LGPD)**: ao terminar (`DONE` ou `FAILED`), as linhas `CREATED`/`SKIPPED` perdem `original` (vira `{}`) e `data` (nulo): o que foi digitado já está no cliente. Só as `ERROR` guardam as células, para "Baixar linhas com erro". A limpeza diária repete isso para as importações terminadas (rede de segurança e as anteriores a 2026-12-22).
- **Limpeza** (cron 4h15, cada passo roda mesmo se outro falhar): importação `QUEUED`/`RUNNING` sem nenhuma escrita há 6 h (`updatedAt`; job perdido no Redis ou `FAILED` que não foi gravado) → `FAILED` como uma última tentativa falha; prévias com mais de 7 dias apagadas; linhas de importações DONE/FAILED com mais de 90 dias apagadas (a importação fica com os totais).

---

## Usuários de Cliente

`ClientUser` é a identidade de login do portal — uma pessoa, não uma empresa. Cada `ClientUser` pode ter acesso a mais de um `Client` (empresa), e o acesso a cada empresa é por departamento (`ClientUserAccess`: `clientUserId` + `clientId` + `departmentId`).

### GET `/client-users` _(ORG_ADMIN | ORG_MANAGER)_ — lista os `ClientUser` da org, com os clientes/departamentos que cada um acessa
### GET `/client-users/:id` _(ORG_ADMIN | ORG_MANAGER)_
### POST `/client-users` _(ORG_ADMIN | ORG_MANAGER)_
```json
{
  "name": "string", "email": "string", "password": "string?", "phone": "string?", "isActive": true,
  "accesses": [{ "clientId": "string", "departmentId": "string" }]
}
```
→ `accesses` obrigatório (mínimo 1) — cada entrada é um par cliente+departamento que esse usuário pode ver no portal
→ Sem `password` (2026-11-30): a pessoa recebe convite para criar a senha (ver **Links de senha**) e a resposta traz `invite: { email, whatsapp }`; criada inativa, fica com o convite pendente e o recebe ao ser reativada. E-mail do portal gravado em minúsculas. Com `password`: segue a regra de senha. Vale também para o usuário novo criado no formulário do cliente (`POST/PATCH /clients`, convite depois de salvar).
→ Listagem e detalhe trazem `invitePending` (nunca criou senha) e `inviteSent` (algum link `INVITE` chegou à pessoa: `deliveredAt` gravado quando o e-mail ou o WhatsApp saiu; links anteriores a 2026-12-22 contam como entregues; convite não usado nunca é apagado pela limpeza). Na tela: pendente + não enviado = **Convite não enviado**; pendente + enviado = **Convite enviado**. `inviteQueued`: a pessoa está no envio aberto e ainda não recebeu.
### POST `/client-users/:id/invite` _(ORG_ADMIN | ORG_MANAGER)_ — reenvia o convite (ativo, da própria org; 404 fora disso; 409 se já criou a senha; 429 se reenviado há menos de 1 min) → `{ email, whatsapp }`
### Envio contínuo de convites — `/client-users/invites/runs` _(ORG_ADMIN | ORG_MANAGER)_ (2026-12-22)
- `POST /client-users/invites/runs` — `{ importId? } | { clientIds? }` (nunca os dois; vazio = todos) → `{ created, added, run }`. 201 quando cria o envio, 200 quando acrescenta pessoas ao que já está aberto ou quando não há ninguém a convidar (`run: null`). Um envio aberto por escritório (índice único parcial). 20/hora por escritório; exige assinatura ativa.
- `POST /client-users/invites/runs/preview` — mesmo corpo → `{ people, startsAt, endsAt, paused }`: quantos entrariam e quando começa e termina, para a confirmação; não grava nada.
- `GET /client-users/invites/runs/current` → `{ run }`: o envio aberto ou o último terminado nos últimos 7 dias; `null` se não houver ou se foi cancelado.
- `POST /client-users/invites/runs/:id/pause | resume | cancel` → o envio atualizado; 409 se a situação não permite, 404 se for de outro escritório. Pausar e cancelar funcionam com a assinatura suspensa.

→ `run`: `id, status (RUNNING|PAUSED|DONE|CANCELLED), total, sent, failed, skipped, pending, waitingNextWindow, heldUntil, estimatedEnd, subscriptionStopped, failures[]`.
→ Quem entra: ativo, `passwordSetAt` nulo, sem nenhum link `INVITE` entregue, com acesso a ao menos um cliente ativo.
→ Quando sai: na janela de envio (dias úteis, das 9h às 18h de Brasília; feriados nacionais e do escritório contam; `invite-window.ts`), uma pessoa a cada `INVITE_BATCH_INTERVAL_MS` (padrão 10000), até `INVITE_DAILY_LIMIT` (padrão 500) por escritório por dia; o que não coube continua sozinho no próximo dia útil. Reenvio individual e link renovado contam no teto, mas nunca são barrados. Contador no Redis `portal-invites-sent:<organizationId>:<AAAA-MM-DD>`, com os links entregues no dia como piso.
→ Antes de cada pessoa o worker reconfere situação do envio, janela, teto e se ela ainda precisa do convite (senão `SKIPPED`). Falha: até 3 tentativas, em dias diferentes, depois `FAILED` (o reenvio individual entregue tira da lista; um novo clique tenta de novo). 3 falhas seguidas, somadas entre as fatias, param o envio por 30 min (`invite-run-hold:<id>`; `heldUntil` na resposta; **Continuar** libera na hora): é o provedor, não os contatos. Um convite por vez por pessoa (`invite-resend:<id>`, 1 min), venha do lote, do escritório ou da própria pessoa. No desligamento do worker, termina a pessoa atual e para. Assinatura suspensa segura o envio.
→ Filas `portal-invite-runs-queue` (fatias de 50 s) e um temporizador no worker que a cada minuto retoma os envios abertos (não depende do Redis). Redis fora do ar não derruba o clique: o ciclo seguinte retoma. Trilha: `portal_invites.started|extended|cancelled`.

### PATCH `/client-users/:id` _(ORG_ADMIN | ORG_MANAGER)_ — mesmo payload, todos os campos opcionais; `accesses` quando enviado substitui os vínculos existentes
### DELETE `/client-users/:id` _(ORG_ADMIN | ORG_MANAGER)_ — soft delete

### GET `/portal/clients` _(CLIENT)_ — `{ id, name }[]` — lista as empresas que o `ClientUser` logado pode acessar; usado pelo portal pra montar o seletor de empresa quando há mais de uma

---

## Boards

### GET `/boards` — ORG_ADMIN/MANAGER: todos | CLIENT: próprio, sem os processos cujas tarefas são todas de departamentos que a pessoa não acompanha, salvo os abertos por uma solicitação dela (`GET /boards/:id` → 404) e sem `assigneeId`, `creatorId` e `tags` nas tarefas, nem o responsável pelo processo
### GET `/boards/:id` — board com colunas e tarefas ordenadas por position
### POST `/boards` _(ORG_ADMIN | ORG_MANAGER)_ — o Colaborador só abre processo ao aprovar uma solicitação (`POST /requests/:id/approve`)
```json
{ "title": "string", "description": "string?", "clientId": "string", "processTemplateId": "string?" }
```
→ Sem `processTemplateId`: board nasce com as 3 colunas padrão (`Pendente`/`Em andamento`/`Concluído`)
→ Com `processTemplateId`: colunas do board são copiadas das colunas do `OSTemplate` (título, ordem, `statusEffect`, `notifyClient` e checklist de documentos) — cópia acontece uma vez na criação, sem vínculo vivo com o template depois
### PATCH `/boards/:id`

---

## Colunas

Não há rota para criar, editar, reordenar ou remover colunas: elas nascem com o processo, copiadas do Modelo de Processo (ou as 3 padrão). Campos de cada coluna: `title`, `position`, `statusEffect` (`NONE|OPEN|STARTED|BLOCKED|DISREGARDED|DONE`), `notifyClient`.
→ `statusEffect` (padrão `NONE`): quando a tarefa entra nessa coluna, o `Task.status` é forçado pro valor configurado (exceto `NONE`, que não altera o status atual) — é assim que uma coluna "Fase" intermediária consegue marcar `STARTED` sem depender de `isFinal`, e uma coluna "Bloqueado" mantém `BLOCKED` mesmo movendo entre colunas do tipo Fase
→ `statusEffect: DONE` também dispara `TASK_COMPLETED`, igual ao antigo `isFinal: true`
→ `notifyClient` (padrão `false`): quando `true`, mover uma tarefa pra essa coluna dispara `TASK_MOVED` pro cliente mesmo que o toggle global "Tarefa movida" da organização esteja desligado — é uma notificação por coluna, não a notificação genérica de qualquer movimentação
→ Documentos vinculados à coluna (via Modelo de Processo) viram `TaskDocumentRequirement` automaticamente na tarefa ao entrar na coluna, sem duplicar se ela passar pela mesma coluna mais de uma vez

---

## Templates de OS

`OSTemplate` define, de uma vez, o conjunto de colunas (com `statusEffect`/`notifyClient`/checklist de documentos) que um board `POST /boards` ou uma Solicitação aprovada com `NEW_BOARD` usa pra nascer já estruturado — sem precisar montar cada coluna manualmente depois. A cópia é feita uma vez na criação do board; editar o template depois não afeta boards já criados a partir dele.

### GET `/process-templates` _(ORG_ADMIN | ORG_MANAGER | ORG_MEMBER)_ — lista templates da org, com colunas e documentos
### GET `/process-templates/:id` _(ORG_ADMIN | ORG_MANAGER | ORG_MEMBER)_
### POST `/process-templates` _(ORG_ADMIN)_
```json
{
  "name": "string",
  "description": "string?",
  "isActive": true,
  "columns": [
    {
      "title": "string",
      "statusEffect": "NONE|OPEN|STARTED|BLOCKED|DISREGARDED|DONE",
      "notifyClient": false,
      "documents": [{ "name": "string" }]
    }
  ]
}
```
→ `columns` obrigatório, mínimo 1 item — ordem do array vira `position`
### PATCH `/process-templates/:id` _(ORG_ADMIN)_ — mesmo payload, todos os campos opcionais; `columns` quando enviado substitui a lista inteira (delete + recreate, não diff incremental)
### DELETE `/process-templates/:id` _(ORG_ADMIN)_ — soft delete (`isActive: false`)

---

## Tarefas

### POST `/columns/:columnId/tasks` _(ORG_ADMIN | ORG_MANAGER | ORG_MEMBER)_
```json
{
  "title": "string",
  "description": "string?",
  "priority": "LOW|MEDIUM|HIGH|URGENT",
  "assigneeId": "string?",
  "dueDate": "ISO8601?",
  "tags": ["string"]
}
```
→ Dispara `TASK_CREATED` → notification queue

### PATCH `/tasks/:id`
### PATCH `/tasks/:id/move`
```json
{ "columnId": "string", "position": 0 }
```
→ `position` é o índice na coluna de destino (além do fim = último); a coluna é renumerada 0..n e a de origem é compactada.
→ **Mesma coluna:** só reordena — sem histórico, sem mudança de status e sem aviso ao cliente (publica `task:moved` no SSE do quadro).
→ Entre colunas: dispara `TASK_MOVED` (com canais `WHATSAPP`+`EMAIL` forçados se `Column.notifyClient: true`, independente do toggle global da org). Se `Column.statusEffect: DONE` → também aplica o status na tarefa e dispara `TASK_COMPLETED`, se ela ainda não estava concluída
→ **Desconsiderar exige motivo:** `PATCH /tasks/:id` com `status: 'DISREGARDED'` ou mover para coluna com `statusEffect: DISREGARDED` sem `reason` (5 a 500 caracteres, após `trim`) → 422 `'Informe o motivo para desconsiderar a tarefa'`, antes de qualquer outra regra de status. O motivo vai para `TaskHistory.reason` (`status_changed`) e para a trilha (`task.disregarded`). Cancelar uma solicitação aprovada desconsidera a tarefa dela com o motivo do cancelamento (tarefa já desconsiderada → 409 `'Essa tarefa já foi desconsiderada'`). O cancelamento usa a regra de "virgem" menos os avisos já enviados ao cliente (eles bloqueiam só excluir e regenerar; o aviso de aprovação da própria solicitação não pode impedir o cancelamento) e continua recusando tarefa com pedido de documento ou entrega configurado.
→ **Reconsiderar só o admin:** tarefa desconsiderada só muda de coluna ou de status pelo ORG_ADMIN; os demais → 403 `'Só o administrador pode reconsiderar uma tarefa desconsiderada'` (reordenar dentro da mesma coluna continua livre). Se o status sai de `DISREGARDED` (PATCH ou mover), é reconsiderar: exige `reason` → 422 `'Informe o motivo para reconsiderar a tarefa'`, grava `status_changed` com o motivo e `task.reconsidered` na trilha, e **não avisa o cliente** (a tarefa volta a aparecer no portal). PATCH que reconsidera um card parado numa coluna de desconsideradas o leva para a coluna do novo status (ou a primeira coluna aberta).
→ **Trava e releitura:** `PATCH /tasks/:id` e `/move` travam a tarefa (`SELECT … FOR UPDATE`) e decidem tudo a partir do estado relido sob o lock (status, coluna, departamento, responsável, visibilidade). Se a tarefa passou a ser concluída só depois do lock (alguém a reabriu no meio), → 409 `'A tarefa mudou enquanto você editava. Atualize a tela e tente de novo.'`
→ Status possíveis (`TaskStatus`): `OPEN` (padrão) | `STARTED` (em andamento, atribuído por coluna com `statusEffect: STARTED`) | `BLOCKED` (impedimento, geralmente por checklist de documento pendente/rejeitado) | `DISREGARDED` (desconsiderada) | `DONE` (concluída)

**Responsável:** `assigneeId` (tarefa/OS) e `responsibleUserId` (processo) precisam ser de usuário ativo da equipe do mesmo escritório — outro escritório ou desativado → 404 `'Usuário não encontrado'` (nada é atribuído nem notificado).
**Tarefa para outro departamento:** quem pode alterar a tarefa (inclusive o membro com a tarefa dele) a passa para qualquer pessoa ativa da equipe, de qualquer departamento. A tarefa **continua no departamento dela** (filas e indicadores); quem recebe passa a vê-la e a ver o processo (contexto), mas só altera as tarefas que são dele; o gerente do outro departamento não passa a vê-la; o departamento de quem recebe não precisa atender o cliente. Ao concluir, fica com quem recebeu (o histórico mostra o caminho).

### DELETE `/tasks/:id` _(ORG_ADMIN | ORG_MANAGER)_
→ Só tarefa **sem histórico** ("virgem", `isTaskPristine` em `src/modules/tasks/task-pristine.ts`). Com histórico → 409 `'Essa tarefa já tem histórico e não pode ser excluída. Use Desconsiderar.'`
→ Conta como histórico: ação de pessoa no histórico (menos `created`), comentário ou anexo (mesmo removidos), entrega feita, aprovação, protocolo, pedido de documento respondido, documento do robô ligado à tarefa, aviso **enviado** ao cliente (`NotificationLog` `SENT`) e ligação com solicitação do cliente. Não conta: o que o sistema fez sozinho (histórico `system`, pausas automáticas), dependências entre OS, entregas e pedidos configurados e ainda não usados.
→ Checagem, cópia e exclusão numa transação só, com a tarefa travada (`SELECT … FOR UPDATE`). A exclusão grava `task.deleted` na trilha de auditoria com a cópia da tarefa. Trilha ocupada por mais de 5 s → 503 `'Muitas alterações ao mesmo tempo neste escritório. Tente de novo.'`
→ Uma coluna com tarefas não pode ser apagada (FK `RESTRICT`).

### Atualizar tarefas geradas pelo modelo _(ORG_ADMIN)_
`POST /recurring-templates/:id/task-updates/preview` e `POST /recurring-templates/:id/task-updates` (várias); `POST /tasks/:id/model-update/preview` e `POST /tasks/:id/model-update` (uma)
→ A prévia compara cada tarefa gerada com o modelo de agora e separa: `CLEAN` (sem movimentação: apagada e gerada de novo), `MOVED` (com movimentação: **nunca apagada**), `BLOCKED` (com o motivo), `CLOSED` (concluída ou desconsiderada) e `EQUAL`. Movimentação é a regra única `isTaskPristine`, conferida de novo com a tarefa travada: o que mudou depois da prévia volta como `moved`, intacto.
→ `MOVED` segue `movedAction` (ou `perTask`): `ADJUST` muda vencimento, meta, competência e o que veio do modelo e ninguém editou (`Task.modelSnapshot`), inclui documentos novos e só retira documento que o modelo pediu e ninguém tocou; não conclui a tarefa, não troca departamento nem responsável. `REPLACE` desconsidera com `reason` (5 a 500) e gera outra na mesma transação, ligadas por `Task.replacesTaskId`. `KEEP` deixa.
→ Tarefa de antes do `modelSnapshot`: título, instruções e prioridade só mudam com `overwriteText: true`; nenhum documento é retirado. Sem movimentação, mas com texto ou visibilidade diferente do modelo, conta como `MOVED` ("possível edição à mão"): antes a edição não deixava registro.
→ Limites do modelo: título e nome de documento 200 caracteres, instruções 10.000, 50 documentos por lista. A prévia mostra até 30 mudanças por tarefa e corta textos em 200 caracteres. Por escritório: 60 prévias e 20 pedidos por minuto.
→ Gerar de novo uma `CLEAN`: excluir a antiga, criar a nova e gravar `task.regenerated` (com a cópia) e `task.regenerated_linked` (`changes.taskId: [antiga, nova]`) acontecem na mesma transação; se a nova não puder nascer, a antiga fica. É o único caminho: as rotas `POST /tasks/:id/regenerate` e `bulk-regenerate` foram removidas em 2026-12-26.
→ `planHash` da prévia diferente do atual → 409. Várias rodam em lote no worker (`GET /recurring-templates/batches/:id`, `kind: 'UPDATE'`, com `updated` e `moved`).
→ Cliente só é avisado do ajuste com `notifyClients: true` (`RECURRING_TASKS_ADJUSTED`, um aviso por cliente, pelos canais ligados no escritório e na recorrência; por ser um pedido explícito, não depende da chave `taskCreated`; `noticeReach` da prévia diz a quem ele chega: `ALL`, `WITH_DOCUMENTS` ou `NONE`). A tarefa nova usa o aviso normal.
→ Tarefa substituída não pode ser reconsiderada enquanto a nova existir (409); excluída a nova, a antiga volta a responder pelo vencimento. `GET /tasks/:id/actions` traz `replaces` e `replacedBy`.
→ Editar título, instruções, competência ou visibilidade de tarefa recorrente grava `details_changed` no histórico e conta como movimentação.

### POST `/tasks/:id/reconsider` _(ORG_ADMIN — checado no service)_
```json
{ "reason": "string (5 a 500)" }
```
→ Volta a tarefa para onde estava antes de ser desconsiderada: status = `fromValue` do último `status_changed` para `DISREGARDED` (dado antigo sem ele: `OPEN`); coluna = se o card está numa coluna de desconsideradas, a coluna de onde veio para ela (o último `moved_to`); senão fica onde está. Coluna apagada → primeira coluna `OPEN` do quadro, senão a primeira. Coluna com status próprio (não `NONE`) decide o status, como num mover.
→ Outros papéis → 403 `'Só o administrador pode reconsiderar uma tarefa desconsiderada'`; sem motivo → 422 `'Informe o motivo para reconsiderar a tarefa'`; tarefa que não está desconsiderada → 422 `'Essa tarefa não está desconsiderada'`.
→ Grava `moved_to` (se mudou de coluna), `status_changed` com o motivo e `task.reconsidered` na trilha, na mesma transação com a tarefa travada. Sem aviso ao cliente.
→ Voltando para concluída, `completedAt` recebe a data em que ela tinha sido concluída (último `status_changed` para `DONE` no histórico), não a de agora; sem esse histórico (dados antigos), agora. Arrastar ou editar o status para concluída grava a data de agora.

### GET `/tasks/:id/actions` _(ORG_ADMIN | ORG_MANAGER | ORG_MEMBER)_
```json
{ "canDelete": false, "canReconsider": false }
```
→ `canDelete`: admin ou gerente, com escopo de escrita na tarefa, e tarefa sem histórico. `canReconsider`: admin e tarefa `DISREGARDED`.

### GET `/boards/:id/tasks/search?q=&priority=&assigneeId=&status=&dueBefore=&dueAfter=`

### GET `/tasks` _(ORG_ADMIN | ORG_MANAGER | ORG_MEMBER)_ — listagem flat de tarefas atravessando todos os boards da org, inclusive o board oculto `RECURRING_SYSTEM` onde moram as Tarefas Recorrentes
**Query:** `?clientId=&assigneeId=&departmentId=&status=OPEN|STARTED|DONE|DISREGARDED|BLOCKED&recurringTemplateId=&dateFrom=&dateTo=&dateField=target|effective&q=`
→ `dateFrom`/`dateTo` filtram por `targetDate` quando `dateField` é omitido ou `target` (padrão, usado por Lista/Kanban)
→ `dateField=effective` filtra por `targetDate` OU, quando `targetDate` é `null`, por `dueDate` — usado pelo modo Calendário pra incluir tarefas de processo comuns (que não têm `targetDate`) na janela do mês visível
→ `ORG_MEMBER` sempre vê só as próprias tarefas (`assigneeId` forçado ao próprio id, independente do que vier na query)
→ Usado pela tela unificada Tarefas (Lista/Kanban/Calendário) pra cruzar tarefas de clientes diferentes agrupadas por status

**Response:** `Task[]`, cada item com `{ id, title, description, status, priority, position, columnId, assigneeId, creatorId, sourceRequestId, departmentId, tags, competence, targetDate, dueDate, recurringTemplateId, visibleToClient, createdAt, updatedAt, department: { id, name }, assignee: { id, name } | null, column: { board: { id, clientId, client: { id, name, codigo } } } }`, ordenado por `targetDate` ascendente

---

## Comentários

### GET `/tasks/:taskId/comments`
### POST `/tasks/:taskId/comments`
→ `{ content, isInternal? }`: `isInternal: true` (só a equipe; do cliente é ignorado) é nota interna — o cliente não a vê na lista, não pode removê-la (404), não recebe WhatsApp/e-mail nem sino, e ela não faz a tarefa aparecer em "Enviar documentos" do portal. A lista da equipe traz `isInternal`.
```json
{ "content": "string" }
```
→ Autor detectado pelo JWT (`userId` ou `clientId` + `organizationId`)
→ Dispara `TASK_COMMENT_ADDED`

### DELETE `/comments/:id` _(autor ou ORG_ADMIN)_

---

## Anexos

### POST `/tasks/:id/attachments` — multipart, max 20MB
→ Todo upload (anexo, documento, protocolo, comprovante, aprovação, solicitação, robô): o tipo vem da extensão (lista permitida) e o **conteúdo precisa conferir** com ela (assinatura do PDF/PNG/JPG/GIF/WEBP/Office/ZIP; texto sem bytes binários) — senão 422 `'O conteúdo do arquivo não confere com a extensão dele. Envie o arquivo original.'`
### GET `/tasks/:id/attachments` — lista com `signedUrl` TTL 1h
### DELETE `/tasks/:id/attachments/:attachmentId`
→ Arquivo que é registro de algo não é removido (409): o arquivo atual de um documento pedido ao cliente ("para trocar, envie outro"), de uma entrega, de um protocolo, o comprovante de pagamento, o lido pelo robô e os de aprovação. Versões antigas e anexos livres podem ser removidos.

---

## Departamentos
### GET `/departments` — lista os departamentos da org; `?withCounts=true` (só ORG_ADMIN, tela de Configurações) traz `peopleCount` (pessoas ativas) e `clientsCount` (clientes ativos atendidos) — 2026-11-18

## Tarefas Recorrentes

### GET `/recurring-templates` _(ORG_ADMIN | ORG_MANAGER)_ — lista templates da org, com listas de documento a pedir/entregar; cada um traz `assignmentsCount` (clientes vinculados ativos)
### GET `/recurring-templates/:id` _(ORG_ADMIN | ORG_MANAGER)_
### POST `/recurring-templates` _(ORG_ADMIN)_
```json
{
  "departmentId": "string",
  "title": "string",
  "description": "string?",
  "periodicity": "WEEKLY|MONTHLY|QUARTERLY|ANNUAL",
  "priority": "LOW|MEDIUM|HIGH|URGENT",
  "dueDayOfPeriod": 1,
  "dueBusinessDayRoll": "NONE|FORWARD|BACKWARD",
  "competenceMonthOffset": 1,
  "targetOffsetDays": 0,
  "targetBusinessDayRoll": "NONE|FORWARD|BACKWARD",
  "extraLeadMonths": 0,
  "autoCompleteOnAllActivitiesDone": false,
  "notifyViaWhatsapp": true,
  "notifyViaEmail": false,
  "visibleToClient": true,
  "isActive": true,
  "documentRequests": [{ "name": "string" }],
  "documentDeliveries": [{ "name": "string" }],
  "dueScope": "FEDERAL|STATE|CITY",
  "onlyListedLocations": false,
  "dueRules": [{ "uf": "SE", "dueDayOfPeriod": 15, "dueBusinessDayRoll": "FORWARD" }]
}
```
→ **Vencimento por localidade (2026-11-17):** `dueScope` padrão `FEDERAL` (uma data para todos, como antes). `STATE`/`CITY`: `dueRules` são exceções de dia + rolagem por UF (`uf`) ou por cidade (`ibgeCityCode`) — competência, meta, documentos e responsável são os da recorrência. Validação (400): federal sem exceções nem `onlyListedLocations`; exceção estadual só com `uf`, municipal só com `ibgeCityCode`; sem local repetido; cidade existente; dia válido para a periodicidade (também ao trocar a periodicidade). No PATCH, `dueRules` enviado substitui a lista; trocar `dueScope` exige mandar as novas exceções (`'Envie as exceções da nova abrangência'`). O PATCH trava a linha da recorrência (`FOR UPDATE`) e valida contra o que está gravado dentro da transação: duas edições simultâneas não misturam abrangência de uma com exceções da outra. Tabela `recurring_due_rules` (CHECK manual: exatamente um de `uf`/`ibgeCityCode`)
→ **Geração:** `resolveDueRule` (`recurrence-location.ts`) usa a exceção do estado/cidade do cliente, senão a data padrão. Cliente sem estado/cidade válidos numa recorrência estadual/municipal, ou fora dos locais com `onlyListedLocations`, gera FAILED com o motivo (`'Cliente X sem estado cadastrado'`, `'... com estado inválido no cadastro (edite o cliente)'` para estado antigo por extenso, `'... sem cidade cadastrada'`, `'... fora dos locais desta recorrência'`) sem criar nada (nem o quadro de recorrentes do cliente) e é reprocessado ao corrigir. Feriados: o calendário do escritório de sempre (nacionais + do escritório)
→ **Geração por vencimento (2026-12-24):** ver "Geração das recorrentes" abaixo. `extraLeadMonths` (0 a 6) abre os meses dessa recorrência com mais antecedência que a regra do escritório. `generationMonthOffset` e `generationDayOfPeriod` ainda são aceitos, mas não decidem mais nada.
→ Vencimento é a âncora: `dueDayOfPeriod`/`dueBusinessDayRoll` definem o vencimento dentro do mês de vencimento; `competenceMonthOffset` deriva a competência subtraindo esse número de meses do mês de vencimento (exceto WEEKLY, onde a competência É a segunda-feira da semana — não há mês de vencimento isolado)
### PATCH `/recurring-templates/:id` _(ORG_ADMIN)_ — mesmo payload, todos os campos opcionais
### DELETE `/recurring-templates/:id` _(ORG_ADMIN)_ — 409 se houver vínculo de cliente ativo

### GET `/recurring-templates/:id/assignments` _(ORG_ADMIN | ORG_MANAGER)_ — lista vínculos de cliente do template — `?q=` filtra por nome do cliente; `client` traz `estado`, `cidade`, `ibgeCityCode`
### POST `/recurring-templates/:id/assignments` _(ORG_ADMIN)_
```json
{ "clientId": "string" }
```
→ 409 se o cliente já estiver vinculado a este template
### PATCH `/recurring-templates/:id/assignments/:assignmentId` _(ORG_ADMIN)_ — `{ "isActive": "boolean?" }`
### DELETE `/recurring-templates/:id/assignments/:assignmentId` _(ORG_ADMIN)_

### Geração das recorrentes (2026-12-24)
→ **Regra do escritório:** todo dia `recurringGenerationDay` (1 a 28, padrão 20) abre o mês seguinte. Meses abertos = o atual, o seguinte a partir desse dia e os de `extraLeadMonths`.
→ **Ocorrência:** `(modelo, cliente, período de vencimento)`, única no banco (`recurring_generation_logs`). O período é o do vencimento antes de antecipar/adiar por fim de semana: `2027-02`, ou `2027-W05` na semanal (a semana é do mês em que vence).
→ **Conferência diária (6h de Brasília, `daily-check.ts`):** gera o que falta nos meses abertos, a partir do início de cada vínculo (`startMonth`). Não depende do dia exato. Mês encerrado, dispensado ou com tarefa já excluída não volta sozinho. Cliente, vínculo ou recorrência desativados não geram; ao reativar, o início passa para o mês atual. Escritório suspenso, cancelado ou com carência vencida não gera; ao voltar, os meses abertos são cobertos. Falha é tentada de novo no dia seguinte e avisa o administrador uma vez.
→ **Trocar a periodicidade** vale a partir do primeiro mês ainda não aberto. Cada registro guarda o mês em que vence (`dueMonth`): mês que já tem tarefa conta como existente na periodicidade nova, passado, aberto ou adiantado, e nunca é gerado por cima; mês dispensado continua dispensado (vindo de semanas, só se todas foram dispensadas); os que ninguém gerou nem dispensou continuam em `/missing`. Falha da periodicidade antiga sai da lista quando o mês é gerado ou dispensado na nova.
→ **Aviso ao cliente (`RECURRING_TASKS_CREATED`):** um por cliente para todas as tarefas geradas juntas, cada pessoa só com os departamentos dela. Pedido de documento segue a chave "Tarefa com impedimento" do escritório; "Tarefa criada" segue a do escritório e as da recorrência. Montado na hora do envio e registrado em cada tarefa (`notification_log_tasks`). O da conferência sai a partir das 8h; 5 segundos entre clientes do mesmo escritório.

### GET `/recurring-templates/generation-rule` _(ORG_ADMIN | ORG_MANAGER)_ → `{ "day": 20 }`
### PUT `/recurring-templates/generation-rule` _(ORG_ADMIN)_ — `{ "day": 1..28 }`; trilha `recurring.rule_changed`
### POST `/recurring-templates/generation-rule/preview` _(ORG_ADMIN)_ — `{ day? , templateId?, extraLeadMonths?, periodicity?, dueDayOfPeriod?, dueMonthAnchor? }`
→ `{ "months": ["2027-02"], "tasks": 12, "firstUnopenedMonth": "2027-02" }`: só o que a mudança acrescenta. Nada é gravado
### GET `/recurring-templates/missing` _(ORG_ADMIN | ORG_MANAGER)_ — meses abertos antes do início do vínculo, sem tarefa e sem dispensa: `[{ templateId, templateTitle, clientId, clientName, duePeriod, dueMonth }]`. O gerente vê só os clientes que ele acompanha (atendidos pelos departamentos dele ou sob responsabilidade dele)
### POST `/recurring-templates/occurrences/skip` _(ORG_ADMIN)_ — `{ "templateId", "items": [{ "clientId", "duePeriod" }] }` (até 2.000)
→ `{ "skipped": number }`. O que já tem tarefa não muda. Período que a recorrência não tem → 400, salvo se há falha registrada nele. Só vencimentos de até 12 meses para cada lado. Trilha `recurring.occurrence_skipped`

### POST `/recurring-templates/batches/preview` e POST `/recurring-templates/batches` _(ORG_ADMIN)_
`{ templateIds? (até 200), clientIds? (até 10.000), months: ["2027-02"], link?, includeSkipped? }`. Prévia → contagens (`toLink`, `toCreate`, `bornLate`, `exists`, `skipped`, `blocked`) e motivos. Criação → 202 `{ batchId }`: vínculos, dispensas e itens na mesma transação; o worker `recurring-batches-queue` cria em fatias de até 50 s, com um aviso por cliente. Queda ou deploy no meio: continua de onde parou (conferência a cada minuto). Um lote por vez em cada escritório, o mais antigo primeiro. Mais de 10.000 vínculos e tarefas → 422; mais de 10 lotes abertos → 409. O que foi dispensado ou excluído depois do pedido não é criado (falha com o motivo), salvo com `includeSkipped`. Trilha `recurring.batch_started` e `recurring.batch_finished`.
### GET `/recurring-templates/by-client/:clientId` _(ORG_ADMIN)_ — recorrências ativas vistas por um cliente: `linked`, `startMonth`, `served`, `inPlace`
### GET `/recurring-templates/batches` e GET `/recurring-templates/batches/:id` _(ORG_ADMIN)_ — andamento, totais e falhas

### GET `/recurring-templates/:id/generation-log` _(ORG_ADMIN | ORG_MANAGER)_ — histórico de gerações (SUCCESS/FAILED/SKIPPED) por vencimento; `dueMonth` é o mês em que o período vence (`null` só na segunda tarefa de um mesmo período, anterior a 2026-12-24). O gerente vê só os clientes que ele acompanha

### POST `/recurring-templates/:id/assignments/bulk-generate` _(ORG_ADMIN)_ — geração manual em lote, pra um template e uma lista de vínculos escolhidos na tela
```json
{ "dueMonth": "ISO8601", "duePeriod": "2027-W05 (opcional)", "assignmentIds": ["string"] }
```
→ `duePeriod` limita a um período do mês: "Gerar novamente" de uma semana que falhou não gera o mês inteiro. Período de antes de uma troca de periodicidade: gera o mês como a recorrência é hoje; se ele já tem tarefa, volta em `failed` com o motivo
→ `dueMonth` é sempre o mês de vencimento escolhido no seletor da tela (não a competência) — ver nota do endpoint de geração manual acima. Pra templates WEEKLY, gera uma Task por semana cujo vencimento cai no mês escolhido
→ Resposta: `{ "generated": number, "alreadyExists": number, "failed": [{ "clientName": "string", "errorMessage": "string" }] }` — uma falha isolada (ID inválido, erro de negócio, exceção pontual) nunca derruba o lote inteiro; cada item entra no balde correspondente
### GET `/recurring-templates/failed-generations` _(ORG_ADMIN | ORG_MANAGER)_ — lista as gerações `FAILED` da org, com nome do cliente resolvido. O gerente vê só os clientes que ele acompanha (atendidos pelos departamentos dele ou sob responsabilidade dele)
→ Resposta: `[{ "templateId": "string", "templateTitle": "string", "clientId": "string", "clientName": "string", "competence": "ISO8601", "duePeriod": "2027-02", "dueMonth": "ISO8601", "retryable": boolean, "errorMessage": "string", "createdAt": "ISO8601" }]`
→ `dueMonth` é o mês do vencimento que falhou — usado pelo botão "Gerar novamente" da tela, que deve reenviar esse valor como `dueMonth` em `POST /:id/assignments/bulk-generate`, nunca a `competence` crua (regenerar com a competência errada gera uma tarefa já vencida)
→ `retryable: false` quando o cliente não está mais vinculado (ativo) a esse template — a tela deve desabilitar/explicar o botão de retry nesse caso em vez de permitir uma tentativa que nunca resolve a falha

### Importação de tarefas recorrentes e modelos de OS por planilha (2026-12-21) _(ORG_ADMIN)_

Fluxo: modelo do escritório → prévia (nada gravado no catálogo) → confirmar (síncrono, tudo ou nada). Tabela `template_imports` (prévia e histórico; `payload` = o que será criado, `preview` = o que a tela mostra, contagens `recurringToCreate`/`osToCreate`/`skipped`/`errors`, `fileSha256`, quem enviou/confirmou). Tarefas criadas ficam ativas e sem clientes; nenhum aviso é disparado.

- **GET `/template-imports/template`** (30/h) — `.xlsx` gerado: Instruções, Recorrentes, OS, Vencimento local, Documentos, Listas (oculta: departamentos, tipos do robô **ativos** globais e do escritório como `"CÓDIGO – Nome"`, Sim/Não, periodicidade, meses, fim de semana, competência, criação, prioridade, UF, tipo de documento) e Meta (`veryHidden`: organizationId, versão `1`). Sem departamento → 409 `'Cadastre ao menos um departamento antes de importar.'`.
- **POST `/template-imports`** (multipart `file`, `.xlsx` ≤ 5 MB, 10/h, `checkSubscription`) → 201 `TemplateImportView`. Mesmas defesas de leitura da importação de clientes (zip inspecionado, worker isolado 20 s, fórmulas recusadas), até 30 colunas por aba, 500 caracteres por célula, linhas por aba: 500 Recorrentes, 500 OS, 6.000 Vencimento local, 5.000 Documentos. Meta de outro escritório/ausente → 422 `'Esta planilha é de outro escritório. Baixe o modelo de novo.'`; versão antiga → 422; aba faltando → 422 `'A planilha não segue o modelo: falta a aba "<aba>".'`; coluna `*` faltando → 422 nomeando aba e coluna; coluna opcional faltando → aviso `'A coluna não está na aba: vale o valor entre parênteses para todas as linhas.'`; coluna fora do modelo → aviso `'Esta coluna não faz parte do modelo e foi ignorada.'` (os dois sem linha, com o cabeçalho na coluna). Tipo do robô na aba Documentos casa ignorando maiúsculas, acentos, espaços em volta do hífen e o tipo do traço (`-`, `–`, `—`). Regras por linha: as da tela (schemas `createTemplateSchema`/`createOSModelSchema` e as mesmas asserções do service: dia do período, regras de local, departamento do escritório, tipo do robô acessível, `'OS com robô precisa pedir competência'`, `'Marque onde essa OS é usada'`) viram erro na linha; nome único entre Recorrentes e OS (repetido → erro nas linhas envolvidas); nome que já existe no escritório (tarefa ou OS, ativa ou não) → linha pulada, e as linhas de Vencimento local/Documentos dela ignoradas; cidade como `Nome/UF` pela tabela do IBGE (uma consulta para todas); só estados ou só cidades por tarefa; até 5.600 locais por tarefa. Próximas datas de cada recorrente (a geração que "Gerar agora" faria hoje, com os feriados nacionais e do escritório do ano anterior até dois anos à frente: uma meta antes de um vencimento de janeiro cai em dezembro), uma por local + `demais locais` (`noTask: true` quando "Só para os locais listados"); aviso (não erro) `'A tarefa seria criada depois do próprio vencimento.'`.
- **GET `/template-imports`** — 50 mais recentes `TemplateImportSummary { id, fileName, status, createdAt, confirmedAt, createdBy, confirmedBy, counts }`.
- **Modelo versão 2 (2026-12-24):** sai sem "Criar a tarefa no dia" e "Do"; entra "Gerar com mais antecedência (Não)". Planilha da versão 1 continua aceita: "2 meses antes do vencimento" vira 1 mês de antecedência, e o dia é ignorado com aviso.
- **GET `/template-imports/:id`** → `TemplateImportView` = summary + `canConfirm`, `preview { rows[{sheet,rowNumber,name,outcome: create|skip|ignored|error}], problems[{sheet,rowNumber,column,message,level}], next{ [linha]: [{place,noTask,dueDate,competence,createdOn,target,bornLate}] } }` (`createdOn` = dia em que nasceria para um cliente vinculado hoje, pela regra do escritório; `target` = data meta, `null` quando igual ao vencimento), `result` (`{ recurring, os: {id,name}[] }` depois de importada). `status` `EXPIRED` = prévia com 7 dias ou mais (calculado na leitura). Prévia ou `payload` que os schemas atuais recusam (gravados por uma versão anterior) → 200 com `canConfirm: false`, sem linhas, e o problema `'Esta prévia foi feita numa versão anterior do sistema. Envie a planilha de novo.'` (log `template_import.stale_preview`), em vez de 500. `canConfirm` = PREVIEW, não expirada, `errors = 0` e algo a criar. Outra org → 404.
- **POST `/template-imports/:id/confirm`** (10/h, `checkSubscription`) → 200 `TemplateImportView` (`IMPORTED`, `result`). Uma transação (`CATALOG_TX`, 30 s): `FOR UPDATE` na importação (outra org → 404; não PREVIEW → 409 `'Esta importação já foi confirmada.'`; 7 dias ou mais → 409 `'A prévia expirou. Envie a planilha de novo.'`; erros ou nada a criar → 422), `pg_advisory_xact_lock` do catálogo do escritório (a mesma trava da criação e edição de tarefa recorrente e modelo de OS na tela; espera até 15 s, depois 409), revalidação dos itens a criar contra o banco de agora (nome já existente → pulado com seus locais e documentos; regra da tela que agora falha → erro na linha). Mudou (linha a criar que deixou de ser, ou erro novo; datas e avisos não contam) → grava a prévia atualizada (contagens, `payload` restante, `next` recalculado) e responde 409 `'Algo mudou desde a prévia. Confira a prévia atualizada antes de importar.'`. Não mudou → `insertTemplate`/`insertOSModel` (as funções da tela) para cada item, status `IMPORTED`, `confirmedById`/`confirmedAt`, `result`, `payload` nulo e evento `template_import.confirmed` na trilha de auditoria (arquivo, hash, nomes criados). Qualquer falha → rollback, a importação continua PREVIEW. `payload` que os schemas atuais recusam (prévia gravada antes de um deploy que mudou as regras) → 409 `'Esta prévia foi feita numa versão anterior do sistema. Envie a planilha de novo.'`. Transação que estoura os 30 s (P2028; no limite das abas levou ~10 s) → 422 `'A importação demorou mais que o permitido e nada foi gravado. Divida a planilha em arquivos menores e envie de novo.'`. Transação que nem começa por falta de conexão livre (também P2028, `Unable to start`) → 503 `'O sistema está ocupado agora e nada foi gravado. Tente de novo em instantes.'`. Outro P2028 (transação perdida ou fechada) → 503 `'Não foi possível concluir a importação e nada foi gravado. Tente de novo.'`. A distinção usa o texto do motor do Prisma 6.19, coberta por `transaction-failure.test.ts` com os dois erros reais. Erro de regra na revalidação aparece com o texto da planilha: `'Departamento não encontrado.'` na coluna Departamento; tipo do robô desativado ou excluído → `'Tipo do robô não encontrado (aba Documentos): ele foi desativado ou excluído.'`. Os feriados da prévia atualizada são lidos antes da transação.
- **Limpeza** (cron 4h15, junto da importação de clientes): `payload` das prévias com mais de 7 dias zerado; o `preview` fica para o histórico.

---

## Solicitações — Escritório

Contraparte, do lado do escritório, das Solicitações abertas pelo cliente no portal (ver `POST /portal/requests`).

### GET `/requests` _(ORG_ADMIN | ORG_MANAGER | ORG_MEMBER)_ — `?status=PENDING|APPROVED|REJECTED|CANCELLED` — cada item traz `processTemplate: { id, name } | null` (o modelo de processo que o cliente pediu)
### GET `/requests/pending-count` _(ORG_ADMIN | ORG_MANAGER | ORG_MEMBER)_ — `{ count: number }`
### GET `/requests/:id` _(ORG_ADMIN | ORG_MANAGER | ORG_MEMBER)_
### GET `/requests/stream?ticket=<ticket>` — SSE, evento `request:changed` (sem payload) a cada mutação de Solicitação da org
### POST `/requests/:id/approve` _(ORG_ADMIN | ORG_MANAGER)_
```json
{ "mode": "EXISTING_BOARD", "boardId": "string", "columnId": "string" }
```
ou
```json
{ "mode": "NEW_BOARD" }
```
→ `EXISTING_BOARD`: cria a tarefa direto na coluna informada de um board já existente do cliente
→ A solicitação fica reservada enquanto é aprovada: outra aprovação, rejeição, pedido de informação ou cancelamento ao mesmo tempo → 409. `EXISTING_BOARD` só aceita processo do cliente que pediu (404)
→ `NEW_BOARD`: cria um board novo pro cliente antes de criar a tarefa — se a `Request` tiver `processTemplateId` (escolhido pelo cliente em `POST /portal/requests`, a partir do catálogo `GET /portal/services`), o board nasce com as colunas desse template (igual a `POST /boards` com `processTemplateId`) e o título do board vira `"<codigo do cliente> - <nome do cliente> — <nome do template>"`; sem `processTemplateId`, o board nasce com as 3 colunas padrão e o título é o próprio título da Solicitação
### POST `/requests/:id/reject` _(ORG_ADMIN | ORG_MANAGER)_
```json
{ "reason": "string?" }
```

---

## Checklist de Documentos da Tarefa

### GET `/tasks/:id/documents` _(ORG_ADMIN | ORG_MANAGER | ORG_MEMBER)_ — lista `requirements` (a pedir) e `deliverables` (a entregar), cada um com `signedUrl` do anexo quando houver
### POST `/tasks/:id/documents/requests` _(ORG_ADMIN | ORG_MANAGER | ORG_MEMBER)_ — adiciona item ad-hoc à lista de documentos a pedir — `{ "name": "string" }` — recalcula o status da tarefa (BLOCKED enquanto houver item PENDING/REJECTED)
### POST `/tasks/:id/documents/deliveries` _(ORG_ADMIN | ORG_MANAGER | ORG_MEMBER)_ — adiciona item ad-hoc à lista de documentos a entregar — `{ "name": "string" }`
### PATCH `/tasks/:id/documents/requests/:reqId` _(ORG_ADMIN | ORG_MANAGER | ORG_MEMBER)_ — aprova/rejeita documento enviado
```json
{ "decision": "APPROVED|REJECTED", "rejectionReason": "string?" }
```
→ `rejectionReason` obrigatório quando `decision: REJECTED`
→ Rejeição dispara `DOCUMENT_REJECTED`
### POST `/tasks/:id/documents/requests/:reqId/upload` _(ORG_ADMIN | ORG_MANAGER | ORG_MEMBER)_ — multipart, max 20MB — upload do lado do escritório pra um item a pedir
### POST `/tasks/:id/documents/deliveries/:reqId/upload` _(ORG_ADMIN | ORG_MANAGER | ORG_MEMBER)_ — multipart, max 20MB — entrega de documento gerado pelo escritório

---

## Portal do Cliente — Documentos da Tarefa

### GET `/portal/tasks/:taskId/documents` _(CLIENT)_ — mesmo formato de `GET /tasks/:id/documents`, mais `approvals` (pedidos de aprovação da tarefa; é por aqui que o cliente responde aos de processo). O comprovante e a observação do escritório ao fechar uma aprovação nunca vão para o portal (nem em `GET /tasks/:id/attachments`). Os links de documento e aprovação em processo levam `&tab=documents`; 404 se a tarefa não pertence ao cliente ou não é `visibleToClient`
### POST `/portal/tasks/:taskId/documents/requests/:reqId/upload` _(CLIENT)_ — multipart, max 20MB — cliente envia o documento pedido pelo escritório
→ Documento já aprovado → 409 `'Este documento já foi aprovado pelo escritório'`; tarefa concluída/desconsiderada → 409 `'A tarefa já foi encerrada pelo escritório'`. A lista de documentos traz do arquivo só `id, filename, mimeType, size, reviewStatus, createdAt` e o `signedUrl` (nunca a chave do storage).
### POST / DELETE `/portal/tasks/:taskId/documents/requests/:reqId/not-applicable` _(CLIENT)_ — "Nada a enviar" (PENDING/REJECTED → `NOT_APPLICABLE`, conta como resolvido igual APPROVED) e desfazer (volta a PENDING). Tarefa DONE ou DISREGARDED recusa os dois com 409 (`'A tarefa já foi encerrada pelo escritório'`; ao desfazer numa DONE, `'A tarefa já foi concluída'`). O escritório pode recusar um `NOT_APPLICABLE` via `PATCH /tasks/:id/documents/requests/:reqId` `{ decision: 'REJECTED', rejectionReason }`.


### DELETE `/portal/tasks/:taskId/documents/requests/:reqId/file` _(CLIENT)_ — remover o arquivo enviado (2026-12-03)
→ Só com o pedido `UPLOADED` e enquanto o escritório não começou: tarefa fora de `STARTED`/`DONE`/`DISREGARDED` e sem registro `assumed` no histórico (assumir, inclusive em lote, trava). Senão 409 `'O escritório já está conferindo. Para trocar o arquivo, fale na conversa.'`; sem arquivo, 409 `'Não há arquivo enviado para remover'`.
→ Pedido volta a `PENDING` (`attachmentId` null, gravação condicionada a ainda estar `UPLOADED` com o mesmo arquivo); o anexo fica `reviewStatus = REMOVED_BY_CLIENT` (não é apagado); histórico `document_removed` (de: pedido, para: arquivo, visível também no portal); aviso no sino para os responsáveis ("<cliente> removeu o arquivo de …"); o recálculo não manda ao cliente o aviso de impedimento. O prazo interno da OS volta a pausar.
→ Só o arquivo que **o cliente** enviou (`uploadedByClientUserId`); o anexado pelo escritório → 409 `'Este arquivo foi anexado pelo escritório. Para trocar, fale na conversa.'`. Pedido `REJECTED` → 409 `'Só dá para remover um arquivo que ainda está em conferência. …'`. A trava (tarefa fora de STARTED/DONE/DISREGARDED e sem `assumed`) entra também como condição da própria gravação; perdeu a corrida → 409 com o motivo.
→ Aviso no sino com tipo próprio `DOCUMENT_REMOVED` ("Arquivo removido pelo cliente" no filtro). Anexos `REMOVED_BY_CLIENT` e `REPLACED` não aparecem no portal (`GET /tasks/:id/attachments` como CLIENT); o escritório vê todos.
→ **Trocar** = novo `POST .../upload` com o pedido `UPLOADED`, sob a mesma trava; a gravação é condicionada ao pedido como foi lido (aprovação no mesmo instante vence, arquivo subido é descartado). `PENDING`/`REJECTED` continuam aceitando envio mesmo com a tarefa Iniciado.
→ Listas do portal (`GET /portal/document-requests` e documentos da tarefa vistos pelo cliente) trazem `clientCanChange`, e a do mês também `fileSize` e `uploadedAt`.
→ `PATCH /tasks/:id/documents/requests/:reqId` aceita `attachmentId` (o arquivo que a pessoa viu): diferente do atual, ou mudança entre a leitura e a gravação, → 409 `'O cliente trocou ou removeu o arquivo enquanto você conferia. Abra o arquivo atual.'`
---

## Portal do Cliente — Documentos recebidos, Início e Enviar documentos (2026-11-12)

Telas do portal desde 2026-12-27: `docs/superpowers/specs/2026-12-27-portal-novo-design.md` (Início em lista única, Conversas, Mais no celular, logo do escritório, "Pedir guia atualizada").

Portal centrado em documentos (spec `docs/superpowers/specs/2026-11-12-portal-cliente-documentos-design.md`). Todo documento que o cliente recebe é um `Protocol`; a entrega (`TaskDeliverable`) concluída numa tarefa `visibleToClient` gera/atualiza o protocolo dela (1:1, `Protocol.deliverableId`). Documento enviado **nunca some** se a tarefa for ocultada depois; só o cancelamento (exceção) o tira do portal. Valores trafegam como string decimal com ponto (`"1234.56"`); o front converte do formato brasileiro.

### GET `/portal/home?clientId=` _(CLIENT)_ — `{ unpaidGuides: { count, overdueCount }, documentsToSend, documentsToSendInProcesses, processesInProgress, dueThisWeek: { kind: 'guide'|'request', id, title, dueDate, amount? }[], unreadMessages: { count, link|null }, pendingApprovals, pendingApprovalLink|null, todo: { kind: 'guide'|'document'|'approval', id, title, taskTitle, dueDate|null, amount|null, rejectionReason|null, link }[], newDocuments: { id, title, createdAt }[] }` — tudo no escopo de departamento do usuário. `unreadMessages.count` = conversas (tarefas) com comentário do escritório não lido no sino; `link` abre a mais antiga. `pendingApprovalLink` abre a aprovação pendente mais antiga. `todo` = tudo o que espera o cliente, por vencimento (sem data no fim); `newDocuments` = até 5 recebidos ainda não abertos, sem as guias que já estão em `todo`
### GET `/portal/protocols?clientId=&search=&competence=AAAA-MM&departmentId=&dueFrom=&dueTo=&paymentStatus=unpaid|paid` _(CLIENT)_ — lista sem `content`; inclui `competence, requiresPayment, amount, paidAt, paidAmount, fileUpdatedAt, departmentName`; exclui cancelados
### GET `/portal/protocols/:id` _(CLIENT)_ — registra `VIEWED`; devolve detalhe + `events` (`type, actorName, detail, createdAt`), `paidBy`, `paymentProof`. 404 fora do escopo ou cancelado
### POST `/portal/protocols/:id/pay` _(CLIENT)_ — JSON `{ amount }` ou multipart (`amount` antes do arquivo + comprovante opcional). Só em guia (`requiresPayment`, senão 422); 409 se já paga (escrita guardada: clique duplo gera um só `PAID`); marca `VIEWED` se ainda não visto
### DELETE `/portal/protocols/:id/pay` _(CLIENT)_ — desfaz (evento `UNPAID`); comprovante fica no histórico de anexos
### GET `/portal/conversations?clientId=&taskId=&requestId=` _(CLIENT)_ — `{ items: { kind: 'task'|'request', id, title, departmentName, competence|null, process|null, unread, link, lastMessage: { content, authorName, fromClient, createdAt }|null }[], hasMore }` — da mensagem mais recente para a mais antiga, até 100. Nota interna e mensagem apagada nunca aparecem. `taskId`/`requestId` inclui uma conversa ainda vazia, se a pessoa puder vê-la. `GET /portal/protocols/:id` traz `conversationTaskId` (nulo se a conversa não aparece em Conversas: tarefa oculta, mês desconsiderado ou processo desativado)
### GET `/portal/document-requests/months?clientId=` _(CLIENT)_ — `{ competence: 'AAAA-MM', pending, total }[]` desc — meses com tarefa recorrente visível (board `RECURRING_SYSTEM`) que tenha pedido de documento, conversa ou aprovação; `pending/total` contam só os pedidos
### GET `/portal/document-requests?clientId=&competence=AAAA-MM` _(CLIENT)_ — agrupado por tarefa: `{ competence, tasks: { taskId, title, departmentName, requests: { id, taskId, name, status, rejectionReason, taskTitle, departmentName }[], approvals: Approval[], unreadMessages }[] }`. Tarefa recorrente visível aparece se tiver pedido, comentário ou aprovação; sem nada, não aparece

## Escritório — guias e ações no documento enviado (2026-11-12)

### POST `/tasks/:id/documents/deliveries` — body `{ name, requiresPayment? }`
### POST `/tasks/:id/documents/deliveries/:reqId/upload` — multipart: `amount` (obrigatório se a entrega exige pagamento → 400 `'Informe o valor da guia'`), `paymentDueDate` (AAAA-MM-DD, padrão = prazo da tarefa) **antes** do arquivo. Gera/atualiza o protocolo e avisa o cliente (`PROTOCOL_CREATED` no primeiro envio, `PROTOCOL_UPDATED` na reentrega, variável `{{paymentInfo}}` com valor e vencimento). Reentregar guia já paga → 409
### POST `/tasks/:taskId/protocols` — aceita também `requiresPayment`, `amount`; grava `competence` da tarefa
### POST `/protocols/:id/replace` — multipart (arquivo + `amount?`/`paymentDueDate?`): substitui o arquivo no mesmo protocolo (evento `REPLACED` com `previousAttachmentId`), cliente é avisado de novo; 409 se paga ou cancelada
### PATCH `/protocols/:id/payment` — `{ amount?, dueDate? }` (evento `AMOUNT_CHANGED` com antes → depois); 409 se paga. Se o valor ou o vencimento mudou de fato, avisa o cliente: `PROTOCOL_UPDATED` (e-mail/WhatsApp) + sino. Trocar o arquivo usa o mesmo aviso; os dois seguem a chave `protocolCreated`
### POST `/protocols/:id/cancel` — `{ reason }` (mín. 3): exceção (ex.: enviado ao cliente errado); sai do portal e dos indicadores; nunca apaga
### GET `/protocols/unpaid?clientId=&departmentId=&competence=AAAA-MM&situation=overdue|upcoming|paid` — guias não pagas (vencidas primeiro, por vencimento) ou pagas (`paidByName`, `paidAmount`)
### GET `/protocols/unpaid/summary` — `{ unpaidCount, unpaidTotal, overdueCount, overdueTotal }` (totais string decimal) — cartão "Guias não pagas" do Dashboard
### Robô (`POST /document-reader/:id/confirmar` e `/trocar-tarefa`) — body aceita `{ deliverableId?, amount?, paymentDueDate? }`. Toda anexação confere CNPJ e competência (AAAA-MM) com a tarefa (422 se não bater); o documento preenche a entrega pendente (uma só: automática; várias: o revisor escolhe) com valor/vencimento lidos (campos `valor` tipo moeda e `vencimento` tipo data) ou informados
### Robô por entrega (2026-11-15) — a obrigação do robô fica em cada documento a entregar (`RecurringTaskTemplateDocument.obligationTypeId` → copiado para `TaskDeliverable.obligationTypeId`); o modelo de recorrente não tem mais obrigação própria. O robô casa o documento lido com a entrega pendente daquela obrigação e grava `ReceivedDocument.deliverableId`; confirmar preenche essa entrega (409 `'Essa entrega já foi feita'` se alguém entregou antes). Nunca entrega sozinho: tudo passa pela fila.
### GET `/document-reader/fila` — cada item traz `suggestion { taskId, taskTitle, clientName, competence, deliverableId, deliverableName, obligationName, requiresPayment, amount, paymentDueDate }`, `checks { cnpj, competence, payment }` (booleanos) e `ready` (sugestão única com tudo conferido)
### POST `/document-reader/confirmar-lote` — `{ ids: cuid[] (1..50) }` → `{ results: [{ id, ok, error? }], summary: { delivered, completed, readyTaskIds, failed } }`; falha de um item não desfaz os outros; `readyTaskIds` = tarefas com tudo entregue que pedem confirmação para concluir
### POST `/tasks/:id/documents/deliveries/:reqId/check` _(staff)_ — multipart só com o arquivo; entrega sem robô → `{ warnings: [], read: {} }`. Com robô → `{ blocked?, warnings: string[], read: { amount?, dueDate? } }`. `blocked` = CNPJ de **outro cliente do escritório** (`'Este documento é de X — não pode ser entregue a Y'`). Avisos: competência diferente (`'Competência do documento: MM/AAAA — a tarefa é de MM/AAAA'`), CNPJ fora da carteira, CNPJ não lido, tipo de documento diferente da obrigação, guia sem valor/vencimento lidos, arquivo não conferível (não-PDF ou não reconhecido)
### `POST .../deliveries/:reqId/upload` com robô — refaz a conferência: `blocked` → 422 (sem exceção); avisos sem o campo `acceptWarnings=true` → 409; com ele entrega e grava no histórico `deliverable_delivered_with_warnings` (`toValue` = `arquivo — avisos`). Valor/vencimento lidos preenchem a guia quando não informados

Visibilidade do `ORG_MEMBER` nessas rotas e em `GET /protocols`/`summary`: `memberBoardWhere` (responsável do processo, responsável de departamento que atende o cliente, ou com tarefa atribuída).

---

## Ordens de Serviço e Processos (2026-11-16)

Spec: `docs/superpowers/specs/2026-11-15-os-processos-design.md`. **OS** = uma tarefa criada de um **Modelo de OS** (avulsa no board `SERVICE_SYSTEM` do cliente, ou etapa de um processo). **Processo** = board `PROCESS` criado de um **Modelo de Processo** (colunas + OS que nascem nele, com dependências).

**Calendário**
### GET `/holidays?year=` → `{ national: {date,name}[], custom: {id,date,name}[] }` · POST `/holidays` `{ date: 'AAAA-MM-DD', name }` (ORG_ADMIN; 409 `'Já existe feriado nesta data'`) · DELETE `/holidays/:id`. Cadastrar ou remover feriado recalcula a meta das OS e processos abertos cuja janela (liberação/abertura → meta) cobre a data.
### GET `/holidays/days?from=AAAA&to=AAAA` (máx. 5 anos) → `string[]` com todos os dias de feriado (nacionais + do escritório). Dia útil = seg–sex menos esses dias; vale para recorrentes (rolagem de vencimento/meta) e prazos de OS/processo. A geração de recorrente usa os feriados do ano do vencimento, do anterior (meta com dias negativos que volta para dezembro) e do seguinte; a prévia do formulário pede do ano anterior a três anos à frente.

**Modelos**
### `/os-models` — GET `?usage=standalone|process` (ativos por uso), GET `/:id`, POST/PATCH/DELETE (ORG_ADMIN). Body: `{ name, description?, departmentId, priority?, visibleToClient?, requiresCompetence, deadlineBusinessDays?: 1..365, autoCompleteOnAllDelivered, usableStandalone, usableInProcess, isActive?, documentRequests: {name}[], documentDeliveries: {name, requiresPayment?, obligationTypeId?}[] }`. 422 `'Marque onde essa OS é usada'`; 422 `'OS com robô precisa pedir competência'`. DELETE de modelo já usado desativa (`{ deactivated: true }`).
### `/process-templates` — além das colunas: `departmentId?` (avalia pedidos), `deadlineBusinessDays?`, `clientCanRequest` (exige departamento: 422 `'Escolha o departamento que avalia os pedidos deste processo'`), `items: { osModelId, columnIndex, dependsOn: number[] }[]` (índices na própria lista; 422 `'Dependência circular entre OS'`, `'Essa OS não é usada em processos'`). Resposta traz `items[{ osModelId, osModel{id,name}, columnPosition, position, dependsOn }]`.

**Abrir**
### POST `/os` `{ osModelId, clientId, competence?: 'AAAA-MM', assigneeId?, dueDate? }` → tarefa da OS (201). 422 `'Informe a competência'`, `'Essa OS é só de processo'`, `'Modelo de OS inativo'`; 404 `'Cliente não encontrado'` fora do escopo.
### POST `/boards` com `processTemplateId` (+ `competence?`) cria o processo e uma OS por item (OS com dependência nasce com `releasedAt = null`). POST `/boards/:id/os` `{ osModelId, columnId, dependsOnTaskIds?, competence?, assigneeId?, dueDate? }` adiciona OS ao processo. Abrir processo revalida os modelos dos itens (422 `'Modelo de OS inativo'`, `'Essa OS não é usada em processos'`), sem deixar board vazio. Os boards `SERVICE_SYSTEM` e `RECURRING_SYSTEM` são únicos por cliente (índices parciais `boards_client_service_system_key` e `boards_client_recurring_system_key`). Streams SSE reconferem a cada minuto se a pessoa continua ativa (e, no processo, o acesso a ele). O cliente recebe `TASK_CREATED` de uma OS que aguarda outra só quando ela é liberada; até lá o portal e o aplicativo a mostram como "Aguardando outra etapa" (`osModelId` com `releasedAt` nulo; `waitingFor` nunca vai ao cliente). Na web, "Novo Processo" escolhe o modelo (pede a competência quando alguma OS do modelo é de um período) e o board do processo tem "Adicionar OS" (modelos usados em processos, coluna e OS que ela espera).

**Prazo, pausa, dependência**
- Meta (`targetDate`) = `releasedAt` + `deadlineBusinessDays` + dias úteis pausados. Pausa (`TaskPause`) enquanto houver documento obrigatório do cliente `PENDING`/`REJECTED` ou aprovação do cliente pendente (`UPLOADED` não pausa) — inclusive a OS que já nasce liberada pedindo documento (nasce pausada). Processo: `BoardPause` quando todas as OS liberadas e abertas estão pausadas; meta do processo = abertura + prazo + pausas; `completedAt` quando todas as tarefas terminam.
- OS não liberada: PATCH de status e `/move` → 409 `'Esta OS aguarda: <títulos>'`. Concluir/desconsiderar libera as dependentes (uma vez; sino `OS_RELEASED`). POST `/tasks/:id/release` `{ reason }` (ORG_ADMIN/ORG_MANAGER, dentro do escopo de escrita: fora dele → 404) libera antes (histórico `os_released_early`).
- PATCH `/tasks/:id` com `status` move o cartão junto: `DONE` vai para a primeira coluna `statusEffect = DONE` do board; reabrir uma tarefa que está numa coluna `DONE` leva à coluna do novo status (ou à primeira não-DONE). Grava `moved_to`.
- GET `/tasks?dateField=period&dateFrom&dateTo` inclui também as tarefas abertas com meta (ou vencimento, sem meta) antes de `dateFrom`.
- Listas trazem `deadline: { state: NONE|ON_TIME|DUE_SOON|LATE|PAUSED|WAITING_DEPENDENCY|DONE, businessDaysLeft?, businessDaysLate?, pausedSinceDays?, officeBusinessDays, clientBusinessDays }` (GET `/tasks`, `/boards`, `/boards/:id` — tarefas e processo) e `waitingFor: string[]`.

**Motivo de atraso**
### `/delay-reasons` — GET (cria os padrões na primeira leitura: Aguardando órgão público, Retrabalho interno, Volume de trabalho, Outro com observação), POST/PATCH/DELETE (ORG_ADMIN; usado → desativa; `PATCH { isActive: true }` reativa).
- PATCH `/tasks/:id` com `status: DONE` e `/tasks/:id/move` para coluna de conclusão aceitam `delayReasonId`, `delayNote`, `processDelayReasonId`, `processDelayNote`. OS atrasada sem motivo → 422 `'Informe o motivo do atraso'`; última OS de processo atrasado → 422 `'Informe o motivo do atraso do processo'`; motivo com observação obrigatória → 422 `'Descreva o motivo'`. Conclusão automática não bloqueia: `delayReasonPending = true`.
- PATCH `/tasks/:id/delay-reason` e `/boards/:id/delay-reason` `{ delayReasonId, delayNote? }` registram antes ou resolvem pendente (escopo de escrita da carteira: fora dela → 404). Histórico `delay_reason_set` / `process_delay_reason_set`. Na web, um processo concluído com atraso sem motivo (fechou sozinho) mostra "Processo concluído com atraso — registrar o motivo" no cabeçalho.

**Listas e indicadores**
### GET `/os?clientId&osModelId&assigneeId&departmentId&boardId&situation&search` — OS (avulsas e de processo) com `deadline`, `process`, `link`; atrasadas primeiro; escopo de Tarefas.
### GET `/boards/:id/stage-times` → `{ columns: {columnId,title,totalBusinessDays,avgBusinessDays}[], os: {taskId,title,officeBusinessDays,clientBusinessDays,state}[] }` (histórico `moved_to` com `fromColumnId`/`toColumnId`; registros antigos sem id casam pelo título).
### GET `/dashboard/os?from=AAAA-MM-DD&to=AAAA-MM-DD` → `{ delaysByReason, pendingReasons, byModel: {kind,id,name,count,avgOfficeBusinessDays,avgClientBusinessDays,lateCount}[] }`. Gerente: só OS dos departamentos dele e processos com alguma tarefa deles.

**Portal e solicitações**
### GET `/portal/services?clientId=` → `{ kind: 'OS'|'PROCESS', id, name, description, departmentId, requiresCompetence }[]` (OS avulsas e processos com `clientCanRequest` dos departamentos do usuário).
- POST `/portal/requests` aceita `osModelId` ou `processTemplateId` (o departamento vem do modelo) e `competence: 'AAAA-MM'`; 422 `'Serviço indisponível'`, `'Informe a competência'`. Aprovação: `{ mode: 'OS', osModelId? }` abre a OS; `NEW_BOARD` com modelo de processo que tem OS abre o processo (`Request.boardId`); `EXISTING_BOARD` aceita `osModelId` e `dependsOnTaskIds`.
- Fila do robô: `suggestion.osModelName` e `suggestion.processTitle`.

## Portal do Cliente — Perfil e Solicitações

`request.user.sub` nas rotas de portal é o id do `ClientUser` (a pessoa logada), não de um `Client`. Rotas que tocam dado de empresa (`requests`, `tasks`, `documents`) exigem `clientId` explícito (body ou query) e validam contra o escopo de acesso do `ClientUser` (`getClientAccessScope`) — 404 se o `ClientUser` não tiver acesso àquele `clientId`.

### GET `/portal/profile` _(CLIENT)_ — dados do `ClientUser` logado
### PATCH `/portal/profile` _(CLIENT)_
```json
{ "password": "string?", "phone": "string?" }
```
→ `phone` (não mais `whatsapp`) — regex `\d{10,15}`

### GET `/portal/clients` _(CLIENT)_ — `{ id, name }[]` — empresas acessíveis pelo `ClientUser` logado
### GET `/portal/office` _(CLIENT)_ — `{ name, logoUrl }` — nome e logo do escritório; sem logo, `logoUrl` nulo e o portal mostra o nome

### GET `/portal/departments` _(CLIENT)_ — departamentos da organização, pra o formulário de nova solicitação

### GET `/portal/tasks/:taskId/history` _(CLIENT)_ — histórico da tarefa visível ao cliente
→ Só as ações que o cliente pode ver (criação, movimentação, status, documentos, entregas, aprovações, anexos, pausa/liberação da OS). Ficam fora responsável/assumir, prioridade, departamento, motivos de atraso, liberação antecipada, avisos do robô e fechamento de aprovação pelo escritório. Campos: `id, action, fromValue, toValue, actorType, actorName, createdAt` (sem `actorId`).

### GET `/portal/requests` _(CLIENT)_ — `?clientId=` **obrigatório** — 400 se ausente, 404 se o `ClientUser` não tem acesso àquele `clientId`
### POST `/portal/requests` _(CLIENT)_
```json
{
  "clientId": "string", "title": "string", "description": "string?", "departmentId": "string?",
  "processTemplateId": "string?"
}
```
→ `processTemplateId` (opcional) é o tipo de solicitação escolhido pelo cliente (ver o catálogo `GET /portal/services`) — fica salvo na `Request` e é usado por `POST /requests/:id/approve` quando o escritório aprova em modo `NEW_BOARD`
→ `clientId` **obrigatório** no body — 404 se o `ClientUser` não tem acesso àquele `clientId`

→ `idempotencyKey` (opcional, 16 a 64 letras, números ou `-`, única por empresa): repetir o envio com a mesma chave e o mesmo conteúdo devolve a solicitação já criada, sem avisar o escritório de novo; com conteúdo diferente → 409. O aplicativo usa quando a resposta do envio se perde.

### GET `/portal/requests/:id` _(CLIENT)_
### PATCH `/portal/requests/:id/cancel` _(CLIENT)_
### POST `/portal/requests/:id/attachments` _(CLIENT)_ — multipart, max 20MB
→ Aceito com a solicitação em análise (`PENDING` ou `NEEDS_INFO`; outra situação → 422). O acesso é conferido antes de ler o arquivo. Resposta e listas (`GET /requests`, `GET /requests/:id`, `GET /portal/requests`, `GET /portal/requests/:id`) trazem cada anexo como `{ id, filename, mimeType, size, uploadedBy, createdAt, url }` — `url` é link temporário (1h); a chave do storage nunca sai da API.

---

## Templates de Mensagem

### GET `/notifications/templates/:event/:channel` _(ORG_ADMIN)_
Retorna template atual ou o template padrão do sistema se não configurado: `{ body, subject?, isDefault, variables: string[] }`.
`variables` = o que esse aviso preenche no envio (`EVENT_VARIABLES` em `src/lib/template.ts`); variável fora da lista sai vazia. A tela de Mensagens só oferece essas e avisa quando o texto usa outra.

### PUT `/notifications/templates/:event/:channel` _(ORG_ADMIN)_
Cria ou atualiza template para o evento + canal.
```json
{
  "subject": "string?",
  "body": "Olá, {{clientName}}! Seu processo *{{taskTitle}}* avançou para *{{toColumn}}*.\n\nAcompanhe: {{portalUrl}}"
}
```

### DELETE `/notifications/templates/:event/:channel` _(ORG_ADMIN)_
Remove template customizado (volta a usar o padrão do sistema).

### POST `/notifications/templates/preview` _(ORG_ADMIN)_
Renderiza prévia do template com dados fictícios.
```json
{
  "event": "TASK_MOVED",
  "channel": "WHATSAPP",
  "body": "Olá, {{clientName}}! ..."
}
```
**Response:**
```json
{
  "rendered": "Olá, João Silva! Seu processo *Abertura de LTDA* avançou para *Aguardando Assinatura*.\n\nAcompanhe: https://tramita.autohubs.com.br/portal"
}
```

---

## Configuração de Notificações

### GET `/notifications/config` _(ORG_ADMIN)_
### PATCH `/notifications/config` _(ORG_ADMIN)_
```json
{
  "whatsappEnabled": true,
  "emailEnabled": false,
  "taskMoved": true,
  "taskCompleted": true,
  "commentAdded": true,
  "taskBlocked": true,
  "maximizebotToken": "Bearer <token>",
  "saveOnTicket": true,
  "startChatbot": false
}
```
→ `maximizebotToken`: ausente ou em branco mantém o token salvo; `null` remove (os avisos por WhatsApp param). Resposta igual à do GET: o token nunca volta, só `maximizebotTokenPreview` mascarado. No banco ele fica cifrado (AES-256-GCM); sem `ENCRYPTION_KEY` válida, salvar token responde 503. Escritório que nunca salvou nada recebe os valores padrão, que já valem para o envio dos avisos.

### POST `/notifications/config/test-whatsapp` _(ORG_ADMIN)_
Envia mensagem de teste para validar configuração MaximizeBot.
```json
{ "number": "5582999999999" }
```
→ `number` pode vir como a pessoa digita (`(82) 99999-1234`): é normalizado para o formato do MaximizeBot (só dígitos, com 55); número inválido → 400 sem chamar o provedor. Token salvo que o servidor não consegue ler → 503, também sem chamar o provedor.

### POST `/notifications/config/test-email` _(ORG_ADMIN)_
Envia email de teste pelo remetente do Tramita (`notificacoes@autohubs.com.br`).
```json
{ "to": "email@teste.com" }
```

### GET `/notifications/logs` _(ORG_ADMIN)_
**Query:** `?page=1&limit=50&status=SENT|FAILED|PENDING&channel=WHATSAPP|EMAIL`

`PENDING`: sendo enviado ou à espera de nova tentativa. `error`: motivo da falha (ver Worker de Notificações).

---

## Central de notificações (sino) — equipe e cliente

Uma linha por destinatário em `in_app_notifications` (`recipientUserId` **ou** `recipientClientUserId`, CHECK no banco), sempre gravada, independente dos toggles de WhatsApp/e-mail. Quem causou o evento não recebe. Cliente: só usuários com acesso à empresa **e** ao departamento do item; tarefa interna (`visibleToClient=false`) nunca notifica o cliente. Emissores em `src/modules/inbox/inbox-events.ts` (falha no sino é logada, nunca derruba a ação).

Destinatário pelo papel do token (CLIENT → usuário do cliente; equipe → usuário). Cada um só lê/marca as próprias (404 nas dos outros).

### GET `/notifications` _(equipe | CLIENT)_
**Query:** `?status=all|read|unread&type=<InAppType>&clientId=&from=AAAA-MM-DD&to=AAAA-MM-DD&q=&cursor=&limit≤50` → `{ items: InAppNotification[], nextCursor|null }` (mais recente primeiro)
### GET `/notifications/unread-count` → `{ count }`
### POST `/notifications/:id/read` · POST `/notifications/:id/unread` → `{ ok: true }`
### GET `/notifications/stream?ticket=` _(equipe | CLIENT, SSE)_
Ticket de `POST /stream/ticket`. Canal da própria pessoa (`inbox:user:<id>` / `inbox:client:<id>`), evento `inbox:changed` (sem payload) a cada notificação nova e a cada leitura — o front recarrega contador, lista e conversas abertas. MASTER → 403.
### POST `/notifications/read-all` → `{ count }`
### POST `/notifications/read-by-request` `{ requestId }` → `{ count }` — o mesmo para a conversa de uma solicitação (`REQUEST_COMMENT`)
### POST `/notifications/read-by-task` `{ taskId }` → `{ count }` — usado ao abrir a conversa da tarefa no portal; marca só as `TASK_COMMENT` daquela tarefa

Retenção: notificações lidas com mais de 180 dias são apagadas pelo cron `inbox-purge` (3h30 BRT). Destinatários da equipe inativos são ignorados.

**Tipos (`InAppType`) e destinatários:**
| Tipo | Quem recebe | Link |
|---|---|---|
| `TASK_COMMENT` | responsável da tarefa (ou do departamento) quando cliente/colega comenta; usuários do cliente quando o escritório comenta | equipe `/app/tasks?task=` (recorrente) ou `/app/board/<id>?task=`; cliente `/portal/send?competence=AAAA-MM&task=` ou `/portal/board/<id>?task=` |
| `REQUEST_CREATED` | responsável do departamento | `/app/requests?request=` |
| `REQUEST_COMMENT` | nos dois sentidos | `/app/requests?request=` · `/portal/requests?request=` |
| `REQUEST_STATUS` | usuários do cliente (aprovada, recusada, precisa de info, cancelada) | `/portal/requests?request=` |
| `DOCUMENT_UPLOADED` | responsável da tarefa | tarefa (equipe) |
| `DOCUMENT_REJECTED` | usuários do cliente | tarefa (cliente) |
| `DOCUMENT_RECEIVED` | usuários do cliente (protocolo novo, "Novo documento: …"; arquivo, valor ou vencimento trocado, "Documento atualizado: …") | `/portal/documents/<protocolo>` |
| `APPROVAL_REQUESTED` | usuários do cliente | tarefa (cliente) |
| `TASK_CREATED` | usuários do cliente (tarefa ou OS nova visível; várias de uma vez, como num processo, viram uma linha por pessoa) | tarefa, ou o processo quando são várias |
| `TASK_MOVED` | usuários do cliente; só com a chave "Tarefa movida" ligada ou a etapa marcada para avisar | tarefa (cliente) |
| `TASK_COMPLETED` | usuários do cliente (tarefa passou a concluída: movida, pela situação ou sozinha; uma vez só; recorrentes concluídas em seguida viram uma linha por pessoa) | tarefa (cliente), ou o início quando são várias |
| `DOCUMENT_REQUESTED` | usuários do cliente (documento a enviar, ou tarefa parada por pendência) | tarefa (cliente), em "Documentos" se houver o que enviar |
| `DUE_REMINDER` | usuários do cliente, na véspera: guia não paga e documento a enviar | a guia ou a tarefa quando é um item só; o início quando são vários |
| `APPROVAL_DECIDED` | quem pediu + responsável da tarefa | tarefa (equipe) |
| `TASK_ASSUMED` | responsável anterior (em lote: 1 linha resumida) | tarefa / `/app/tasks` |
| `TASK_ASSIGNED` | novo responsável (criação por pessoa, edição, transferência em lote resumida) — geração automática de recorrentes não notifica | tarefa / `/app/tasks` |
| `BOARD_ASSIGNED` | responsável do processo novo | `/app/board/<id>` |

Tarefas recorrentes geradas juntas viram uma linha por pessoa, no mesmo horário da mensagem (8h quando a geração é automática), com ou sem mensagem ligada; ajuste ao modelo com "avisar o cliente" também toca ("tarefas atualizadas"). **Conclusão** avisa pela mensagem e pelo sino no momento em que a tarefa passa a `DONE`, por qualquer caminho; se foi a entrega de um documento que a concluiu, só o documento é avisado, e reconsiderar uma desconsiderada não avisa. **Mais um documento** pedido em `POST /tasks/:taskId/documents` numa tarefa já `BLOCKED` grava dois avisos com 5 minutos de espera (`TASK_BLOCKED` e `TASK_DOCUMENTS_BELL`, `saveMoreDocumentsNotice`): os pedidos seguidos se juntam, e na hora de sair só vai se ainda faltar documento.

**Recorrentes concluídas** (`recurringTemplateId` preenchido) são avisadas juntas, por cliente: saem 5 minutos depois da última conclusão e no máximo 30 minutos depois da primeira, em dois avisos independentes de `pending_notices` (`RECURRING_TASKS_COMPLETED` para e-mail e WhatsApp, `RECURRING_COMPLETED_BELL` para sino e push). O que entra é relido no envio: reaberta, oculta ou excluída fica de fora. Cada pessoa vê só os departamentos dela; com uma tarefa só, usa o texto de `TASK_COMPLETED`. A chave "Tarefa concluída" segura a mensagem, não o sino. OS e tarefas de processo continuam avisadas na hora, uma a uma.

**Lembrete na véspera** (`modules/notifications/due-reminders.ts`, cron `due-reminders`, 9h de Brasília): guias não pagas (`Protocol.dueDate`) e documentos a enviar (`Task.dueDate`) que vencem no dia seguinte, com as mesmas regras do Início do portal. Um aviso por empresa e dia de vencimento: a marca em `client_due_reminders` e os dois avisos de `pending_notices` (`DUE_REMINDER`, só e-mail, e `DUE_REMINDER_BELL`, sino e push) são gravados na mesma transação, então rodar de novo não repete. O que entra é relido no envio (pago, enviado ou com a data mudada fica de fora; passado o vencimento, não sai nada) e cada pessoa vê só os departamentos dela. Vencimento mudado pelo escritório é lembrado de novo na véspera da data nova. A chave `dueReminder` segura o e-mail, não o sino. Escritório inativo, suspenso ou cancelado e empresa desativada não recebem (conferido de novo ao mandar o e-mail e ao tocar o sino). Falha em uma empresa não segura as outras: a rotina roda de novo (até 5 vezes) e avisa só quem faltou. Marcas com mais de 30 dias do vencimento são apagadas pela própria rotina.

O aviso das recorrentes fica em `pending_notices` (`RECURRING_TASKS_BELL`) e a linha do sino é gravada na mesma transação que o apaga: não se perde nem se repete. Uma ação toca o sino do cliente uma vez só, com a notícia mais importante: pendência, depois conclusão, depois mudança de etapa. Ação do próprio cliente não avisa o cliente, a não ser que ela conclua a tarefa. Solicitação aprovada toca só a aprovação, a não ser que a tarefa criada peça documento. Tarefa sem nada a responder, fora de processo, abre o Início (o portal não tem página para ela). Fora "Tarefa movida", as chaves do escritório não valem para o sino.

`GET /tasks?taskId=<id>` (equipe) devolve só essa tarefa, ignorando os filtros da tela e respeitando o escopo — usado pelo link da notificação. Os itens da lista trazem `awaitingApproval`.

---

## Aprovação do cliente (`task_approvals`)

`Approval = { id, taskId, title, message, status: PENDING|APPROVED|CHANGES_REQUESTED|CLOSED_BY_OFFICE, requestedAt, requestedByName, decidedAt, decisionNote, closeReason: APPROVED_OUTSIDE|NO_RESPONSE|null, waitedDays, decidedByName, decidedByClient, fileName, fileUrl (assinada), proofName, proofUrl }`

### POST `/tasks/:id/approvals` _(equipe, multipart: `title`, `message?` antes do arquivo `file`)_ → 201 `Approval`
Tarefa fora do escopo → 404; só vê (não pode mexer) → 403 `Assuma a tarefa para alterá-la`; tarefa interna → 422 `Só tarefas visíveis ao cliente podem pedir aprovação`; encerrada → 409; já existe pendente → 409 `Já existe uma aprovação aguardando o cliente nesta tarefa`. Trava a linha da tarefa (mesmo lock do gate de conclusão). Histórico `approval_requested`; aviso `APPROVAL_REQUESTED` (WhatsApp/e-mail, toggle `approvalRequested`) + sino.
### GET `/tasks/:id/approvals` _(equipe)_ → `Approval[]`
### POST `/approvals/:id/close` _(equipe)_ — JSON `{ reason, note }` ou multipart com os mesmos campos antes do `file` (print opcional)
`note` obrigatória nos dois motivos. Exige poder mexer na tarefa (fora do escopo 404; só vê → 403 `Assuma a tarefa para alterá-la`). Grava `decidedByUserId`, `decidedAt`, `waitedDays` (dias inteiros desde o pedido). Histórico `approval_closed_by_office`.
O cliente vê as aprovações dentro de `GET /portal/document-requests` (cada tarefa traz `approvals`).
### POST `/portal/approvals/:id/approve` _(CLIENT)_ `{ note? }` · POST `/portal/approvals/:id/request-changes` _(CLIENT)_ `{ note }` (obrigatória)
Histórico `approval_approved` / `approval_changes_requested`; pedido de ajuste avisa quem pediu e o responsável atual (`APPROVAL_CHANGES_REQUESTED`, toggle `approvalChangesRequested`, link para a tarefa); sino `APPROVAL_DECIDED`. Pedido de ajuste não dispara a conclusão automática. Tarefa encerrada → 409 (`Approval.taskClosed = true` no portal).

Arquivo e comprovante de uma aprovação não podem ser removidos em `DELETE /tasks/:id/attachments/:id` (409). Comprovante enviado num fechamento recusado (409) é descartado.

**Regras:** decisão e fechamento são escritas protegidas (`updateMany` com `status: PENDING`) — quem chega depois recebe 409 `Essa aprovação já foi <aprovada pelo cliente | respondida com pedido de ajuste | fechada pelo escritório>`. Com aprovação `PENDING` a tarefa não conclui (409 `Há aprovação do cliente pendente`) por `PATCH /tasks/:id`, por mover para coluna `DONE` nem pela conclusão automática do checklist. Decidir/fechar recalcula o status (a conclusão automática pode acontecer em seguida).

---

## Worker de Notificações (BullMQ)

O aviso é gravado em `pending_notices` (`enqueueNotification`, `src/lib/queue.ts`) logo depois da ação e só sai
da tabela quando termina. A fila `notice-queue` leva apenas o id (`{ noticeId }`) para o envio sair na hora; com o
Redis fora ou reiniciado, o worker acha o aviso na busca que faz no banco a cada minuto.

**Conteúdo (`payload`, validado com Zod ao processar):**
```typescript
interface NotificationJob {
  event: string
  organizationId: string
  recipientType?: 'CLIENT' | 'USER'   // padrão: CLIENT
  clientId?: string
  userId?: string
  taskId?: string
  requestId?: string
  metadata: Record<string, string | undefined>
  channels?: MessageChannel[]
  forceChannels?: MessageChannel[]    // ignora o interruptor do evento
}
```

**Lógica do worker (`src/workers/notices.worker.ts`):**
1. Reserva o aviso por 5 min (renovados a cada mensagem): dois workers nunca pegam o mesmo.
2. Confere `NotificationConfig` (evento e canais), destinatários e acesso, como estão **agora**.
3. Para cada pessoa e canal, grava a linha em `NotificationLog` (`PENDING`) **antes** de enviar. Um aviso retomado
   pula quem já tem resultado e reaproveita o texto da primeira tentativa.
4. Resultado de cada envio (`src/lib/delivery-error.ts`):

| Falha | WhatsApp | E-mail |
|---|---|---|
| Conexão não feita, 429, 503 | tenta de novo | tenta de novo |
| Token salvo ilegível (`ENCRYPTION_KEY` ausente ou trocada) | tenta de novo, nada saiu | não se aplica |
| Sem resposta (tempo esgotado, conexão cortada), outros 5xx | `FAILED`, "Sem confirmação do provedor", **nunca reenvia** | tenta de novo (o Resend descarta a repetição pela chave `notice/<id do log>`) |
| Recusado (outros 4xx: número ou e-mail inválido) | `FAILED` | `FAILED` |

   Envio interrompido no meio (worker derrubado): WhatsApp vira `FAILED`, "Sem confirmação do provedor"; e-mail vai de novo com a mesma chave.

5. Novas tentativas após 1, 5, 15 e 60 min (5 no total); depois, `FAILED`.
6. Aviso com mais de 24 h não sai: fica no histórico como `FAILED`, "Não enviado: o aviso passou de 24 horas na fila".

**Push do aplicativo do cliente (`src/workers/push-delivery.ts`):** todo aviso do sino do cliente vai também para os celulares da pessoa.
- Na mesma transação do sino é gravado um aviso próprio em `pending_notices` (`CLIENT_PUSH`), só para quem tem celular com notificação ligada. É separado do e-mail: um não espera, não repete e não cancela o outro. As chaves do escritório não valem para o push.
- Na hora de enviar, só recebem as sessões não encerradas, dentro do prazo, com a senha atual, de pessoa ativa. O mesmo celular recebe uma vez; no máximo os 10 últimos celulares usados.
- Fila própria (`push-queue`): com o Expo lento, os e-mails não esperam.
- Push enviado não impede excluir nem refazer a tarefa, como o sino.
- Texto fixo por tipo (`src/lib/push-text.ts`), com o nome do escritório no título: nunca valor, nome de documento nem de tarefa. `data` leva só identificadores, para o toque abrir o item: `notificationId`, `accountId` (a contabilidade), `link`, `type` (o evento) e, quando houver, `clientId` (a empresa), `taskId` e `requestId`.
- Expo fora do ar, 429 ou 5xx: tenta de novo nos mesmos intervalos. Repetir não duplica: o segundo toma o lugar do primeiro na tela.
- 15 min depois o worker pergunta ao Expo se a Apple ou o Google aceitou (`receiptDueAt`); sem resposta, repete a cada 15 min por 24 h. `DeviceNotRegistered` desliga o aparelho. Recusa vira `FAILED` no histórico.
- Histórico em `notification_logs`, canal `PUSH`, destinatário "e-mail (modelo do celular)". Sem `EXPO_ACCESS_TOKEN`, nada é enviado.
- O sino das recorrentes toca mesmo depois de 24 h parado (só mostra o que ainda está aberto); o prazo de 24 h do push conta a partir do sino.

**Envio MaximizeBot:**
```typescript
await axios.post(
  'https://app.maximizebot.com.br/backend/api/messages/send',
  {
    number: recipient.phone,
    body: renderedTemplate,
    saveOnTicket: config.saveOnTicket,
    startChatbot: config.startChatbot,
    linkPreview: true
  },
  { headers: { Authorization: openSecret(config.maximizebotToken) } } // cifrado no banco
)
```

---

## Webhook Asaas

### POST `/webhooks/asaas`
Recebe eventos do Asaas. Token **só** no header `asaas-access-token` (o configurado no painel do Asaas; `?accessToken=` na URL → 401, porque ficaria em log de proxy). Corpo validado com Zod (inválido → 400); evento não tratado → 200 e ignorado. Só age em escritório `billingMode: ASAAS`.

| Evento Asaas            | Ação no Tramita                                 |
|-------------------------|--------------------------------------------------|
| `PAYMENT_CONFIRMED`     | `subscriptionStatus = ACTIVE`, renova período   |
| `PAYMENT_OVERDUE`       | `subscriptionStatus = GRACE_PERIOD` (7 dias); ignorado se o mesmo pagamento já foi confirmado (evento fora de ordem) |
| `PAYMENT_DELETED`       | só registra no histórico (cobrança apagada/renegociada não suspende o escritório) |
| `SUBSCRIPTION_DELETED`  | `subscriptionStatus = CANCELLED` (reentrega não duplica) |

**Idempotência:** histórico e mudança de status na mesma transação, histórico primeiro; o índice único `(asaasPaymentId, event)` faz a reentrega do mesmo evento de um pagamento ser só confirmada (200), sem reaplicar.
**Suspensão:** vem da carência vencida (`checkSubscription` suspende na próxima ação) ou do Master. `SUSPENDED` e `CANCELLED` bloqueiam toda alteração (403); a leitura continua.

---

**Cabeçalhos de segurança:** toda resposta da API leva os do `@fastify/helmet` (`X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, HSTS, `Cross-Origin-Resource-Policy: same-site`).

---

## SSE — Tempo Real

### POST `/stream/ticket`

Autenticado por header (`Authorization: Bearer <accessToken>`, qualquer perfil). Devolve
`{ "ticket": "<aleatório>" }`, guardado no Redis (`sse-ticket:<ticket>`) por **30s** e **de uso
único**: a rota de stream consome (`GETDEL`) na conexão. O `EventSource` não manda header, então o
JWT nunca vai na URL — o que aparece em log de proxy/histórico é um ticket já inútil. O web pede um
ticket novo a cada (re)conexão. `?token=` não é mais aceito (401).

### GET `/boards/:id/stream?ticket=<ticket>`

401 sem ticket, ticket inválido/expirado/já usado. 404 se o processo não existe na org, se o
CLIENT não tem acesso à empresa ou se o ORG_MEMBER não enxerga o processo.
Para o CLIENT os eventos chegam **só com o nome** (`data: {}`): título e ids não saem pelo stream (ele não filtra por departamento nem por `visibleToClient`); o portal recarrega pela API, que filtra.

**Eventos emitidos:**
```
event: task:moved
data: {"taskId":"...","fromColumn":"...","toColumn":"...","position":2}

event: task:created
data: { ...taskPayload }

event: task:updated
data: {"taskId":"...","changes":{...}}

event: comment:added
data: {"taskId":"...","comment":{...}}

event: heartbeat
data: {"ts":1717200000}
```

---

## Relatório PDF

### GET `/clients/:clientId/report?month=YYYY-MM` _(ORG_ADMIN | ORG_MANAGER)_
Retorna `Content-Type: application/pdf`. Cache Redis 1h.

**Removido em 2026-06-28** — endpoint não existe mais nesta versão da API
(Chromium/Puppeteer inflava a imagem Docker). Reimplementação futura
planejada com abordagem mais leve.

---

## Segurança

- JWT RS256, access 15min, refresh 7d (Redis)
- Middleware `verifyOrg`: `organizationId` do token deve corresponder ao recurso
- Middleware `checkPlanLimit`: valida limite de clientes antes de criar
- Middleware `checkSubscription`: bloqueia mutações se `subscriptionStatus = SUSPENDED`
- Rate limiting: 100 req/min por IP
- Senhas: bcrypt cost 12
- URLs de anexo: assinadas com TTL 1h