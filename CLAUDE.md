# CLAUDE.md — Tramita

> SaaS da AutoHubs para acompanhamento de processos entre escritórios contábeis e seus clientes — qualquer fluxo de trabalho do escritório (legalização, fiscal, folha de pagamento, etc.), não só um tipo específico.

## Contexto do Produto

**Tramita** é um SaaS B2B multi-tenant com três camadas de acesso:

1. **AutoHubs (Master)** — você (Max). Configura planos, onboarda escritórios, monitora receita e assinaturas Asaas.
2. **Escritório Contábil (Organization)** — tenant pagante. Gerencia seus processos internos e os clientes dele via Kanban.
3. **Cliente Final** — acessa portal read-only para acompanhar andamento dos processos, podendo comentar.

Documentação completa:
- `ARCHITECTURE.md` — visão geral, stack, fluxos, modelo de billing
- `SCHEMA.md` — mapa das tabelas de recorrentes e desenho das primeiras fases; o schema completo e atual é `apps/api/prisma/schema.prisma`
- `SPEC.md` — todos os endpoints, payloads, worker de notificações
- `TASKS.md` — checklist de implementação em 9 fases

---

## Stack

- **Backend:** Node.js 22 + TypeScript strict + Fastify v5 + Prisma v6 + BullMQ + Redis
- **Frontend:** React 19 + Vite + TailwindCSS v4 + shadcn/ui + @dnd-kit/core
- **WhatsApp:** MaximizeBot API (`POST https://app.maximizebot.com.br/backend/api/messages/send`)
- **Email:** Resend, com remetente único do Tramita (`src/lib/mailer.ts`)
- **Billing:** Asaas (assinaturas recorrentes + webhooks)
- **Storage:** Backblaze B2
- **PDF:** Puppeteer
- **Infra:** Docker + Dokploy + Traefik

---

## Convenções

- Comentários e variáveis em **inglês**, mensagens de usuário em **português (pt-BR)**
- TypeScript `strict: true` — sem `any`, sem `as unknown`
- Validação Zod em todas as entradas (body, params, query)
- Erros via `AppError` customizado com `statusCode` + `message`
- Logs via Pino — nunca `console.log` em produção
- Path aliases: `@/` → `src/`

---

## Estrutura de Módulo (obrigatória)

```
src/modules/<nome>/
  <nome>.routes.ts    // rotas Fastify + preHandler de auth
  <nome>.service.ts   // lógica de negócio (único ponto de acesso ao Prisma)
  <nome>.schema.ts    // schemas Zod
  <nome>.types.ts     // types derivados dos schemas
```

---

## Documentação da API (obrigatória ao mexer em rota)

Criou, alterou ou removeu rota (caminho, método, papel, body, query)? No **mesmo commit**:

1. Atualizar a entrada no catálogo `apps/api/src/api-docs/` (`access` / `work` / `client` / `system.ts`):
   chave `"MÉTODO /caminho/:param"`, `summary` em pt-BR, `body`/`querystring` apontando para o schema Zod
   que o handler usa, `upload` para multipart. Rota removida → remover a entrada.
2. Papel checado **dentro do service** (o probe não enxerga, o body falha antes) → declarar `roles` na entrada.
3. Rota pública nova → incluir em `PUBLIC` de `apps/api/src/plugins/openapi.ts`.
4. Regenerar e commitar: `pnpm --filter api audit:routes && pnpm --filter api docs:api`
   (atualiza `docs/api-inventory.md`, `docs/api/openapi.json` e `docs/api/llms.md`).
5. Atualizar `docs/SPEC.md` se o comportamento mudou.

`src/plugins/openapi.test.ts` falha se faltar entrada ou sobrar entrada sem rota; texto desatualizado o
teste não pega — revisar o resumo/descrição à mão. Referência local: `API_DOCS_ENABLED=true` →
`http://localhost:3000/reference/` (nunca em produção).

---

## Middlewares Críticos

| Middleware          | Onde aplicar                        | O que faz                                      |
|---------------------|-------------------------------------|------------------------------------------------|
| `verifyJWT`         | Todas as rotas autenticadas         | Valida e decodifica JWT RS256                  |
| `verifyOrg`         | Rotas de org (`/boards`, `/tasks`)  | Valida `organizationId` do token vs recurso    |
| `checkSubscription` | Rotas de mutação (POST/PATCH/DELETE)| Bloqueia se `subscriptionStatus = SUSPENDED`   |
| `checkPlanLimit`    | `POST /clients`                     | Valida `clientsCount < plan.maxClients`        |
| `requireRole`       | Rotas por perfil                    | Valida role mínimo necessário                  |

---

## Interpolação de Templates de Mensagem

Variáveis disponíveis para templates (WhatsApp e Email) — a lista completa e o que cada aviso preenche ficam em `EVENT_VARIABLES` (`src/lib/template.ts`):

```typescript
interface TemplateVars {
  clientName: string       // Nome do cliente final
  orgName: string          // Nome do escritório
  taskTitle: string        // Título da tarefa/processo
  fromColumn?: string      // Etapa anterior (task.moved)
  toColumn?: string        // Nova etapa (task.moved)
  portalUrl: string        // https://tramita.autohubs.com.br/portal
  commentText?: string     // Texto do comentário (comment_added)
  commentAuthorName?: string
}
```

Função de interpolação (`src/lib/template.ts`):
```typescript
export function renderTemplate(body: string, vars: TemplateVars): string {
  return body.replace(/\{\{(\w+)\}\}/g, (_, key) => vars[key as keyof TemplateVars] ?? '')
}
```

---

## Client MaximizeBot (`src/lib/maximizebot.ts`)

```typescript
import axios from 'axios'
import { openSecret } from '@/lib/encryption'

interface SendMessagePayload {
  number: string
  body: string
  saveOnTicket?: boolean
  startChatbot?: boolean
  linkPreview?: boolean
  mediaType?: 'image' | 'video' | 'audio' | 'document'
  mediaPath?: string
}

export async function sendWhatsApp(token: string, payload: SendMessagePayload) {
  return axios.post(
    'https://app.maximizebot.com.br/backend/api/messages/send',
    payload,
    { headers: { Authorization: openSecret(token), 'Content-Type': 'application/json' } }
  )
}
```

O `token` vem de `NotificationConfig.maximizebotToken` da organização, cifrado no banco: passar como está, `sendWhatsApp` abre (`openSecret`) na hora de enviar.

---

## Client Backblaze B2 (`src/lib/b2.ts`)

Backblaze B2 é S3-compatible — usar o SDK `@aws-sdk/client-s3` com endpoint customizado.

```typescript
import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'

export const b2 = new S3Client({
  endpoint: process.env.B2_ENDPOINT,         // https://s3.us-west-004.backblazeb2.com
  region: process.env.B2_BUCKET_REGION,      // us-west-004
  credentials: {
    accessKeyId: process.env.B2_KEY_ID!,
    secretAccessKey: process.env.B2_APP_KEY!,
  },
})

export async function uploadFile(key: string, body: Buffer, mimeType: string) {
  await b2.send(new PutObjectCommand({
    Bucket: process.env.B2_BUCKET_NAME,
    Key: key,
    Body: body,
    ContentType: mimeType,
  }))
}

export async function getSignedDownloadUrl(key: string, ttlSeconds = 3600) {
  return getSignedUrl(b2, new GetObjectCommand({
    Bucket: process.env.B2_BUCKET_NAME,
    Key: key,
  }), { expiresIn: ttlSeconds })
}

export async function deleteFile(key: string) {
  await b2.send(new DeleteObjectCommand({
    Bucket: process.env.B2_BUCKET_NAME,
    Key: key,
  }))
}
```

Dependências: `@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner`.

---

## Variáveis de Ambiente

```env
# Banco
DATABASE_URL=postgresql://user:pass@localhost:5432/tramita

# Redis
REDIS_URL=redis://localhost:6390

# JWT
JWT_PRIVATE_KEY=<RS256 PEM — \n como separador de linha>
JWT_PUBLIC_KEY=<RS256 PEM — \n como separador de linha>

# Asaas
ASAAS_API_KEY=<chave da conta AutoHubs no Asaas>
ASAAS_BASE_URL=https://api.asaas.com/v3
ASAAS_WEBHOOK_SECRET=<secret para validar payload>

# Backblaze B2
B2_KEY_ID=<applicationKeyId do plano B2>
B2_APP_KEY=<applicationKey do plano B2>
B2_BUCKET_NAME=tramita
B2_BUCKET_REGION=us-west-004
B2_ENDPOINT=https://s3.us-west-004.backblazeb2.com

# App
PORT=3000
NODE_ENV=development
APP_URL=https://tramita.autohubs.com.br   # endereço do app: links de aviso; em produção a API aceita esta origem, tramita. e app.tramita.
VITE_API_URL=https://api.tramita.autohubs.com.br   # endereço da API, entra na compilação do web (obrigatório no build de produção)
# Rotas internas (usadas para montar links em emails/WhatsApp)
APP_PORTAL_PATH=/portal
APP_MASTER_PATH=/master

# Criptografia do token do WhatsApp no banco (src/lib/encryption.ts). Trocar ou perder a chave = cadastrar os tokens de novo
ENCRYPTION_KEY=<32 bytes hex — AES-256>
```

---

## Testes

### Setup
```bash
# Banco de teste (rodar uma vez)
createdb tramita_test
DATABASE_URL_TEST=postgresql://user:pass@localhost:5432/tramita_test \
  pnpm --filter api prisma migrate deploy
```

### Executar
```bash
# Unitários + integração (API)
pnpm --filter api test

# Watch mode
pnpm --filter api test:watch

# Cobertura
pnpm --filter api test:coverage

# Frontend
pnpm --filter web test

# E2E (Playwright)
pnpm --filter web test:e2e
```

### Antes de merge na main: `pnpm ci:local`

Faz na máquina o que o CI do GitHub fazia (créditos limitados: lá o CI só roda à mão, em Actions > CI > Run workflow).
Clona o último commit numa pasta limpa, sem o `.env`, com Postgres e Redis descartáveis (portas 5543 e 6399), e apaga tudo no fim.

```bash
pnpm ci:local              # só as partes que mudaram desde origin/main
pnpm ci:local all          # tudo
pnpm ci:local api web      # partes escolhidas: api, web, e2e, mobile
```

O que está fora do commit não entra, e o que se testa é a branch atual: se a main andou, juntar a main nela antes. Falhou: os logs ficam na pasta indicada em `/tmp`. Mudou o `ci.yml`, mudar também
`scripts/ci-local.sh`. O deploy no Dokploy não espera nenhum dos dois.

### Configuração Vitest (`apps/api/vitest.config.ts`)
```typescript
import { defineConfig } from 'vitest/config'
import tsconfigPaths from 'vite-tsconfig-paths'

export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    environment: 'node',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],  // limpa banco antes de cada arquivo
    coverage: {
      provider: 'v8',
      include: ['src/modules/**', 'src/lib/**'],
      thresholds: { lines: 80, functions: 80 }
    }
  }
})
```

### Helper de teste (`apps/api/src/test/setup.ts`)
```typescript
import { prisma } from '@/lib/prisma'
import { buildApp } from '@/server'

export const app = buildApp()  // instância Fastify isolada

beforeAll(async () => { await app.ready() })
afterAll(async () => { await app.close(); await prisma.$disconnect() })

// Limpa tabelas entre testes (ordem respeitando FK)
afterEach(async () => {
  await prisma.$transaction([
    prisma.notificationLog.deleteMany(),
    prisma.taskHistory.deleteMany(),
    prisma.comment.deleteMany(),
    prisma.task.deleteMany(),
    prisma.column.deleteMany(),
    prisma.board.deleteMany(),
    prisma.client.deleteMany(),
    prisma.user.deleteMany(),
    prisma.organization.deleteMany(),
  ])
})
```

## Comandos

```bash
# Setup
pnpm install
openssl genrsa -out private.pem 2048
openssl rsa -in private.pem -pubout -out public.pem

# Migrations
# Use os scripts abaixo. Desde 2026-11-12 o `apps/api/prisma.config.ts` carrega o .env da
# raiz (antes o CLI direto não achava DATABASE_URL e aplicava no banco errado); um DATABASE_URL
# passado na linha de comando continua tendo prioridade (ex.: banco de teste).

pnpm --filter api migrate:dev --name <nome>      # desenvolvimento (DATABASE_URL do .env raiz). Sem `--` antes de --name: com ele o Prisma ignora o nome e fica esperando input
pnpm --filter api migrate:deploy                  # produção / CI
pnpm --filter api migrate:reset                   # reset completo (destrutivo — confirmar antes)

pnpm --filter api prisma db seed   # planos padrão + MASTER user + G2A como org

# Dev
pnpm --filter api dev     # porta 3000
pnpm --filter web dev     # porta 5173

# Docker completo
docker compose up -d
```

---

## Ordem de Implementação

Seguir **TASKS.md** fase por fase sem pular etapas.

**Critério de conclusão antes de avançar:**
- Fase 1: login retorna JWT válido com role correto
- Fase 2: Master consegue criar plano e ver lista de orgs
- Fase 3: cadastro de escritório cria customer + subscription no Asaas, webhook atualiza status
- Fase 4: CRUD completo de boards/colunas/tarefas funcional
- Fase 5: mensagem WhatsApp chega ao número de teste ao mover tarefa, template customizado é usado se existir
- Fase 6: drag-and-drop funcional, tela de templates com preview funcionando
- Fase 7: cliente faz login no portal e vê o board dele
- Fase 8: SSE atualiza board em tempo real, busca filtra corretamente
- Fase 9: `docker compose up` sobe tudo, domínios acessíveis

---

## Decisões de Arquitetura

| Decisão | Escolha | Motivo |
|---|---|---|
| Isolamento de tenant | middleware na camada app | Sem overhead de RLS, Prisma `where: { organizationId }` em todas as queries |
| Templates de mensagem | tabela `MessageTemplate` + fallback sistema | Escritório personaliza sem depender de redeploy |
| Billing | Asaas (recorrente via webhook) | Max já tem conta, API simples, boleto nativo |
| WhatsApp | MaximizeBot API | Documentação fornecida, token por org |
| Email | Resend, remetente único (`EMAIL_FROM`) | Não há SMTP por escritório: os avisos saem de `notificacoes@autohubs.com.br` |
| Auth cliente final | email + senha própria | Não tem conta Microsoft ou Google obrigatória |
| Domínios | `tramita.` (sistema), `api.tramita.` (API), `docs.tramita.` (ajuda), todos em `autohubs.com.br`; página de venda em `autohubs.com.br/tramita` (repo `autohubs-site`) | Um subdomínio por serviço: o Traefik não conhece rotas do app; CORS em produção só para `APP_URL`, `tramita.` e `app.tramita.`; roteamento por role no app |
| `app.tramita.` | Desativado em 2026-12-26, sem redirecionamento | Só a TechBR usava; links antigos não abrem, e convite pendente se resolve com **Reenviar convite** |
| SSE vs WebSocket | SSE | Unidirecional, sem lib extra, suficiente para o caso |