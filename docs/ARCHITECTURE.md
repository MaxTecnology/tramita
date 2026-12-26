# Tramita — SaaS de Acompanhamento de Processos

> Produto da AutoHubs — autohubs.com.br

## Visão Geral

SaaS B2B voltado a escritórios contábeis para gestão e transparência de processos com seus clientes — qualquer fluxo de trabalho do escritório (legalização, fiscal, folha de pagamento, etc.), não um tipo de processo específico. O escritório contrata um plano e oferece ao cliente final um portal para acompanhar o andamento de cada processo em tempo real.

---

## Hierarquia de Tenants

```
AutoHubs (Master)
    ├── Painel Admin — configura planos, onboarda escritórios, vê receita
    └── Escritório Contábil (Organization — tenant pagante)
            ├── Plano ativo com limite de clientes
            ├── Assinatura recorrente via Asaas
            ├── Usuários internos (Admin, Gerente, Colaborador)
            ├── Templates de mensagem personalizados (WhatsApp + Email)
            └── Clientes do escritório
                    └── Portal de acompanhamento de processos
```

---

## Stack Técnica

### Backend
- **Runtime:** Node.js 22 + TypeScript (strict)
- **Framework:** Fastify v5
- **ORM:** Prisma v6 + PostgreSQL 16
- **Filas:** BullMQ + Redis 7
- **Auth:** JWT RS256 — access 15min + refresh 7d (Redis)
- **WhatsApp:** MaximizeBot API (`POST /backend/api/messages/send`)
- **Email:** Nodemailer + SMTP (ou Resend)
- **Storage:** Backblaze B2 (S3-compatible)
- **PDF:** ~~Puppeteer~~ (removido em 2026-06-28 — Chromium inflava a imagem Docker; reimplementação futura com abordagem mais leve)
- **Billing:** Asaas API (assinaturas recorrentes + webhooks)
- **Validação:** Zod
- **Logs:** Pino

### Frontend
- **Framework:** React 19 + Vite
- **Estilo:** TailwindCSS v4 + shadcn/ui
- **DnD:** @dnd-kit/core + @dnd-kit/sortable
- **HTTP:** axios + @tanstack/react-query v5
- **Roteamento:** react-router-dom v7
- **Upload:** react-dropzone
- **Tempo real:** EventSource nativo (SSE)

### Testes
- **Runner:** Vitest (unitário + integração — API e frontend)
- **API integração:** Fastify `inject()` + banco PostgreSQL dedicado (`tramita_test`)
- **Frontend:** Vitest + @testing-library/react + jsdom
- **E2E:** Playwright
- **Cobertura:** Vitest coverage (c8) — mínimo 80% em `services/` e `lib/`

### Infra
- **Containerização:** Docker + Docker Compose
- **Deploy:** Dokploy + Traefik
- **Servidor:** Ubuntu 24.04
- **TLS:** Let's Encrypt via Traefik
- **Postgres e Redis:** serviços gerenciados pelo Dokploy, fora do `docker-compose.prod.yml`
- **Migrations:** aplicadas pelo entrypoint da `api` na subida (`RUN_MIGRATIONS=true`); o `worker` não migra
- **Saúde:** `/health` (Docker) e `/health/ready` (monitor externo: banco, Redis e batimento do worker)
- **Containers:** rodam como usuário `node`, com limite de memória (api 1 GB, worker 1,5 GB) e log rotacionado (5 × 10 MB)
- **Operação:** backup, restauração, monitor e variáveis em `docs/OPERACAO.md`

---

## Estrutura de Pastas

```
tramita/
├── apps/
│   ├── api/
│   │   ├── src/
│   │   │   ├── modules/
│   │   │   │   ├── auth/
│   │   │   │   ├── master/           # Painel AutoHubs — planos, orgs, receita
│   │   │   │   ├── organizations/    # CRUD de escritórios
│   │   │   │   ├── plans/            # Planos e limites
│   │   │   │   ├── subscriptions/    # Assinaturas Asaas
│   │   │   │   ├── users/            # Usuários internos do escritório
│   │   │   │   ├── clients/          # Clientes finais do escritório
│   │   │   │   ├── boards/           # Boards de processos
│   │   │   │   ├── columns/          # Etapas do processo (colunas Kanban)
│   │   │   │   ├── tasks/            # Tarefas/processos
│   │   │   │   ├── comments/         # Comentários internos e do cliente
│   │   │   │   ├── attachments/      # Anexos (Backblaze B2)
│   │   │   │   ├── notifications/    # Config de notificações por org
│   │   │   │   ├── templates/        # Templates WhatsApp + Email por org
│   │   │   │   ├── reports/          # Relatórios PDF
│   │   │   │   └── stream/           # SSE — tempo real
│   │   │   ├── lib/
│   │   │   │   ├── prisma.ts
│   │   │   │   ├── redis.ts
│   │   │   │   ├── queue.ts
│   │   │   │   ├── maximizebot.ts    # Client HTTP MaximizeBot
│   │   │   │   ├── mailer.ts         # Nodemailer/Resend
│   │   │   │   ├── asaas.ts          # Client HTTP Asaas
│   │   │   │   ├── b2.ts               # Client Backblaze B2
│   │   │   │   ├── pdf.ts
│   │   │   │   └── sse.ts
│   │   │   ├── plugins/
│   │   │   │   ├── auth.ts
│   │   │   │   ├── cors.ts
│   │   │   │   └── rate-limit.ts
│   │   │   └── server.ts
│   │   └── prisma/
│   │       ├── schema.prisma
│   │       └── seed.ts
│   └── web/
│       └── src/
│           ├── pages/
│           │   ├── master/           # Painel AutoHubs
│           │   │   ├── Dashboard.tsx
│           │   │   ├── Organizations.tsx
│           │   │   ├── Plans.tsx
│           │   │   └── Revenue.tsx
│           │   ├── internal/         # Painel do escritório
│           │   │   ├── Dashboard.tsx
│           │   │   ├── Board.tsx
│           │   │   ├── Clients.tsx
│           │   │   ├── Users.tsx
│           │   │   ├── Templates.tsx # Configuração de mensagens
│           │   │   └── Settings.tsx
│           │   └── portal/           # Portal do cliente final
│           │       ├── Board.tsx
│           │       ├── Reports.tsx
│           │       └── Profile.tsx
│           ├── components/
│           │   ├── kanban/
│           │   └── ui/
│           └── hooks/
├── docker-compose.yml
├── .env.example
└── pnpm-workspace.yaml
```

---

## Perfis de Acesso

| Role            | Escopo         | Permissões                                                      |
|-----------------|----------------|-----------------------------------------------------------------|
| `MASTER`        | AutoHubs       | Tudo — planos, escritórios, billing, métricas globais          |
| `ORG_ADMIN`     | Escritório     | Configura usuários, clientes, templates, assinatura            |
| `ORG_MANAGER`   | Escritório     | CRUD tarefas, move cards, vê todos os clientes                 |
| `ORG_MEMBER`    | Escritório     | Atualiza apenas tarefas atribuídas a ele                       |
| `CLIENT`        | Portal         | Lê board próprio, comenta, baixa anexos e relatórios           |

---

## Modelo de Planos e Billing

### Planos (configurados pelo Master AutoHubs)
Cada plano define:
- Nome (ex: "Starter", "Pro", "Enterprise")
- Limite de clientes ativos
- Preço mensal (BRL)
- Features habilitadas (relatório PDF, SSE, anexos, etc.)

### Cobrança via Asaas
- Escritório se cadastra (`POST /organizations/register`, público) → AutoHubs cria customer no Asaas
- Escolhe plano → AutoHubs cria subscription recorrente no Asaas
- Asaas cobra automaticamente (boleto ou cartão)
- Webhook Asaas → API Tramita atualiza status da assinatura
- Assinatura vencida → escritório entra em modo restrito (read-only) após 7 dias de grace period
- **Caminho alternativo:** o Master também pode cadastrar um escritório manualmente pelo painel (`POST /master/organizations`), com status `ACTIVE` direto (sem trial) e a integração com a Asaas como checkbox opcional — usado pra onboarding manual sem depender do fluxo de autosserviço nem da cobrança automática.

### Controle de Limite
- Middleware `checkPlanLimit` em `POST /clients` valida `clientsCount < plan.maxClients`
- Dashboard do escritório exibe uso atual vs limite do plano

---

## Templates de Mensagem

Cada escritório configura seus próprios templates para cada evento. As variáveis disponíveis são interpoladas no momento do envio.

### Variáveis disponíveis por evento

| Variável          | Descrição                              |
|-------------------|----------------------------------------|
| `{{clientName}}`  | Nome do cliente final                  |
| `{{orgName}}`     | Nome do escritório contábil            |
| `{{taskTitle}}`   | Título da tarefa/processo              |
| `{{fromColumn}}`  | Etapa anterior                         |
| `{{toColumn}}`    | Nova etapa                             |
| `{{dueDate}}`     | Data de vencimento formatada           |
| `{{portalUrl}}`   | Link direto para o portal do cliente   |
| `{{commentText}}` | Texto do comentário (quando aplicável) |

### Template padrão (fallback se escritório não configurar)
```
task.moved (WhatsApp):
"📋 *{{orgName}}*
Olá, {{clientName}}! Seu processo *{{taskTitle}}* avançou para a etapa *{{toColumn}}*.
Acompanhe: {{portalUrl}}"

task.completed (WhatsApp):
"✅ *{{orgName}}*
Olá, {{clientName}}! Seu processo *{{taskTitle}}* foi concluído com sucesso!"

task.comment_added (WhatsApp):
"💬 *{{orgName}}*
Novo comentário no processo *{{taskTitle}}*.
Acesse o portal para responder: {{portalUrl}}"

task.due_date_approaching (WhatsApp):
"⏰ *{{orgName}}*
O processo *{{taskTitle}}* vence em 24h ({{dueDate}}).
Acesse: {{portalUrl}}"
```

---

## Fluxo de Notificações (MaximizeBot)

```
Evento (tarefa movida, comentada, vencimento)
    ↓
Grava em pending_notices (banco) → BullMQ "notice-queue" leva só o id
    ↓                                (sem Redis: o worker busca no banco a cada minuto)
Worker busca:
  - NotificationConfig do escritório (evento habilitado?)
  - Template personalizado (ou fallback padrão)
  - Interpola variáveis no template
    ↓
Log em NotificationLog (PENDING), um por pessoa e canal
    ↓
POST https://app.maximizebot.com.br/backend/api/messages/send
  { number, body, saveOnTicket: true }
    ↓
Log vira SENT | FAILED; o aviso sai de pending_notices quando todos têm resultado
    ↓
Falha passageira: nova tentativa em 1, 5, 15 e 60 min, até 24 h
WhatsApp sem confirmação do provedor: nunca reenvia
```

---

## Fluxo de Billing (Asaas)

```
Escritório se cadastra no Tramita
    ↓
API cria Customer no Asaas (POST /customers)
    ↓
Escritório escolhe plano
    ↓
API cria Subscription no Asaas (POST /subscriptions)
  { customer, billingType, value, cycle: MONTHLY }
    ↓
Asaas processa cobrança automaticamente
    ↓
Webhook POST /webhooks/asaas
  PAYMENT_CONFIRMED → ativa/renova assinatura
  PAYMENT_OVERDUE   → inicia grace period (7 dias)
  PAYMENT_DELETED   → suspende escritório
```

---

## Fluxo SSE — Tempo Real

```
Usuário abre board
    ↓
POST /stream/ticket (Authorization: Bearer <jwt>) → ticket de uso único, 30s
    ↓
GET /boards/:id/stream?ticket=<ticket>
    ↓
Conexão SSE mantida aberta
    ↓
Qualquer mutação na API emite evento para todos conectados no board
    ↓
Frontend: react-query atualiza cache sem reload
```

Para múltiplas instâncias: Redis Pub/Sub como broker de eventos SSE.

---

## Domínios

Tudo sob `autohubs.com.br`, um subdomínio por serviço (decidido em 2026-11-30, revisto em 2026-12-26):

| Endereço | Serviço |
|---|---|
| `tramita.autohubs.com.br` | O sistema (SPA): `/login`, `/register`, `/master`, `/app`, `/portal` |
| `app.tramita.autohubs.com.br` | Endereço antigo do sistema: só redireciona para o mesmo caminho em `tramita.` |
| `api.tramita.autohubs.com.br` | API Fastify (inclui `/webhooks/asaas`) |
| `docs.tramita.autohubs.com.br` | Ajuda de uso (Starlight) |
| `autohubs.com.br/tramita` | Página de venda (repositório `autohubs-site`, fora deste) |

**`app.tramita` não deve ser removido** (decisão de 2026-12-26): convites, redefinições de senha e avisos já
enviados por e-mail e WhatsApp usam esse endereço. O redirecionamento fica no proxy (Dokploy/Traefik), não neste
repositório, e precisa manter o caminho e os parâmetros: o link de senha é `/senha?token=...`. O sistema pede
para não ser indexado (`noindex` em `apps/web/index.html`); quem aparece na busca é a página de venda.
**Pendente:** o redirecionamento ainda não foi ligado; desde o deploy de 2026-12-26 o `app.tramita` está fora do ar
(`docs/OPERACAO.md`, §1).

Não há white-label — identidade visual única do Tramita/AutoHubs. O Traefik não precisa
conhecer rotas do app. Em produção a API só aceita do navegador `APP_URL`, `tramita.` e `app.tramita.`, este para as
abas abertas antes da mudança (`plugins/cors.ts`, `lib/app-url.ts`). O login usa token guardado no navegador (não
cookie), por endereço: a sessão aberta em `app.tramita` não passa para `tramita`, e cada pessoa entra de novo uma vez.
O roteamento pós-login é feito pelo app com base no `role` do JWT.

| URL (app) | Destino |
|---|---|
| `/login` | Login único (todos os perfis) |
| `/master` | Painel AutoHubs — `role: MASTER` |
| `/app` | Painel do escritório — `role: ORG_*` |
| `/portal` | Portal do cliente final — `role: CLIENT` |

### Lógica de redirect pós-login

```
POST /auth/login → JWT com role
    ↓
Frontend lê role do token
    ↓
MASTER      → /master/dashboard
ORG_ADMIN   → /app/dashboard
ORG_MANAGER → /app/dashboard
ORG_MEMBER  → /app/board (board padrão da org)
CLIENT      → /portal/board
```

Qualquer tentativa de acessar rota fora do próprio role retorna redirect para `/login`.