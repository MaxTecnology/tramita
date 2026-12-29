# Operação em produção — Tramita

Para quem opera a VPS (Dokploy). Os comandos rodam no **host da VPS**. O banco não é acessado
diretamente: tudo passa pelo container da API (`autohubs-tramita-klglnj-api-1`) ou pelo painel do Dokploy.

## 1. Deploy

- O deploy é feito pelo Dokploy a partir do repositório. O `docker-compose.prod.yml` define `api`, `worker`, `web` e `docs`.
  Postgres e Redis são serviços do próprio Dokploy, fora deste compose.
- **Migrations rodam sozinhas** quando o container da `api` sobe (`apps/api/entrypoint.sh`). O `worker` não
  migra (`RUN_MIGRATIONS=false`). Conferir no log da api: `Aplicando migrations...` seguido de
  `All migrations have been successfully applied` ou `No pending migrations to apply`.
- **Antes de um deploy com migration**: rodar o backup manual do Postgres no Dokploy (§4) e as checagens
  que a entrega pedir (ex.: contar linhas de tabelas que ganham índice). Fazer o deploy em horário de pouco uso:
  uma migration que espera a trava de uma tabela segura quem vier depois dela. Só as da trilha de auditoria desistem
  sozinhas (10 s).
- **Se a migration falhar**, a api não sobe e entra em reinício. O banco fica no estado anterior (o script da
  migration roda inteiro ou nada), **mas o Prisma marca a migration como falha** e todo deploy seguinte para
  com o erro `P3009` até alguém liberar. Subir de novo sem liberar não resolve.
  1. Ver o erro no log da api (`docker logs --tail 100 autohubs-tramita-klglnj-api-1`).
     Se foi trava (`lock timeout`/`canceling statement due to lock timeout`), basta repetir em horário mais calmo.
     Se foi outra coisa, corrigir o código antes.
  2. Liberar com a **imagem nova** da api, num container avulso que não migra (o worker novo não sobe enquanto
     a api não fica healthy — `depends_on` no compose —, e o worker antigo que segue no ar tem a imagem anterior,
     sem a pasta da migration nova). O `DATABASE_URL` sai da configuração do próprio container da api:
     ```bash
     docker run --rm --network dokploy-network \
       -e "$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' autohubs-tramita-klglnj-api-1 | grep '^DATABASE_URL=')" \
       --entrypoint node autohubs-tramita-klglnj-api \
       ./node_modules/prisma/build/index.js migrate resolve --rolled-back <nome_da_migration>
     ```
     O nome é a pasta em `apps/api/prisma/migrations/` que aparece no erro.
  3. Fazer o redeploy no Dokploy. A migration roda de novo do zero; o worker sobe depois que a api fica healthy.
  Enquanto a api não sobe, os avisos esperam no banco e os outros jobs (leitura de PDF, importação) no Redis: nada se perde, só atrasa
  (aviso com mais de 24 h não sai mais; fica como falha no histórico).
  Migration que passe de ~150 s (60 s de `start_period` + 3 checagens de 30 s) faz a api ser marcada unhealthy e o
  deploy falhar mesmo dando certo no banco: para migration longa, subir o `start_period` antes.
  Migrations deste projeto são sempre aditivas: voltar o código para a versão anterior funciona sem desfazer a migration.
  - **Exceção, avisos do sino (`20261228090000_client_task_notices`):** a versão anterior não conhece os tipos novos, e a lista
    do sino do cliente dá erro 500 se houver um deles gravado (o resto do portal funciona). Ao voltar para antes dela: backup,
    parar a `api` e o `worker`, rodar o comando abaixo e só então subir a versão antiga. O aviso continua com título, texto e
    link; só o rótulo do tipo vira "Andamento de solicitação".
    ```sql
    UPDATE in_app_notifications SET type = 'REQUEST_STATUS'
    WHERE type IN ('TASK_CREATED', 'TASK_MOVED', 'TASK_COMPLETED', 'DOCUMENT_REQUESTED');
    ```
  - **Exceção, push do aplicativo (`20261228100000_push_notices`):** a versão anterior não conhece o canal `PUSH`, e o histórico de
    notificações do escritório dá erro 500 se houver linha dele (só há depois de ligar o `EXPO_ACCESS_TOKEN`). Ao voltar para antes
    dela: backup, parar a `api` e o `worker`, rodar o comando abaixo (guarda uma cópia do histórico de push antes de tirar) e só
    então subir a versão antiga.
    ```sql
    -- Trocar AAAAMMDD pela data. Se a cópia já existir, dá erro e nada é apagado
    BEGIN;
    CREATE TABLE notification_logs_push_backup_AAAAMMDD AS SELECT * FROM notification_logs WHERE channel = 'PUSH';
    DELETE FROM notification_logs WHERE channel = 'PUSH';
    COMMIT;
    ```
    Depois de conferida, remover a tabela de cópia: ela usa os tipos do banco e atrapalha uma migration que precise recriá-los.
  - **Exceção, recorrentes concluídas (`20261228110000_recurring_completed_notice`):** a versão anterior não conhece o evento
    `RECURRING_TASKS_COMPLETED`, e o histórico de notificações do escritório dá erro 500 se houver linha dele. Ao voltar para antes
    dela: backup, parar a `api` e o `worker`, rodar o comando abaixo e só então subir a versão antiga. O histórico continua, com o
    rótulo "Tarefa concluída" (não se desfaz). O texto personalizado desse aviso fica guardado e volta a valer com a versão nova.
    ```sql
    UPDATE notification_logs SET event = 'TASK_COMPLETED' WHERE event = 'RECURRING_TASKS_COMPLETED';
    ```
  - **Exceção, lembrete de vencimento (`20261229090000_due_reminders`):** a versão anterior não conhece o evento nem o tipo
    `DUE_REMINDER`, e o histórico de notificações do escritório e a lista do sino do cliente dão erro 500 se houver linha dele. Ao
    voltar para antes dela: backup, parar a `api` e o `worker`, rodar os comandos abaixo e só então subir a versão antiga. O
    texto personalizado desse aviso e os lembretes ainda na fila se perdem; no resto só o rótulo muda, para "Pendência sua" no sino e
    "Tarefa com impedimento" no histórico (não se desfaz).
    ```sql
    BEGIN;
    -- O que ainda ia ser tentado de novo não sai mais
    UPDATE notification_logs SET status = 'FAILED', error = 'Não enviado: volta de versão', "sendingSince" = NULL
    WHERE event = 'DUE_REMINDER' AND status = 'PENDING';
    UPDATE in_app_notifications SET type = 'DOCUMENT_REQUESTED' WHERE type = 'DUE_REMINDER';
    UPDATE notification_logs SET event = 'TASK_BLOCKED' WHERE event = 'DUE_REMINDER';
    DELETE FROM message_templates WHERE event = 'DUE_REMINDER';
    DELETE FROM pending_notices WHERE payload->>'event' IN ('DUE_REMINDER', 'DUE_REMINDER_BELL') OR payload->'push'->>'event' = 'DUE_REMINDER';
    COMMIT;
    ```
- Desligamento: no deploy, a api espera até 10 s pelas requisições em andamento e o worker até 25 s pelos
  jobs em andamento (`stop_grace_period` 15 s / 30 s).
- Limites de memória: api 1 GB e worker 1,5 GB. Antes do primeiro deploy com limite, e de tempos em tempos, conferir o uso real:
  ```bash
  docker stats --no-stream | grep tramita
  ```
  Se a api ou o worker passarem de ~70 % do limite, aumentar em `deploy.resources.limits.memory`.

### Mudança de `app.tramita` para `tramita` (feita em 2026-12-26)

O domínio `tramita.` passou para o serviço `web`, o `APP_URL` mudou no Dokploy e o `app.tramita` saiu, sem redirecionamento
(decisão do Max). Links enviados antes dessa data não abrem: para convite pendente, usar **Reenviar convite**
(o administrador criado pelo Master usa **Esqueci minha senha**).

Se um dia for preciso recuperar esses links, basta incluir de novo o domínio `app.tramita.autohubs.com.br` no serviço `web`
(porta 80, HTTPS), com o registro DNS ainda apontando para a VPS, e fazer o deploy: a API ainda aceita essa origem (`apps/api/src/lib/app-url.ts`).

## 2. Variáveis de ambiente (painel do Dokploy)

- A api não sobe sem `DATABASE_URL`, `REDIS_URL`, `JWT_PRIVATE_KEY` e `JWT_PUBLIC_KEY`. O worker não sobe sem
  `DATABASE_URL` e `REDIS_URL`. O log diz qual variável falta, só o nome.
- `ENCRYPTION_KEY` (64 caracteres hexadecimais, igual na `api` e no `worker`) cifra o token do WhatsApp de cada escritório.
  Tokens salvos antes de 2026-12-26 são cifrados quando o worker sobe (log `saved WhatsApp tokens encrypted`).
  - **Antes do primeiro deploy com a cifragem**, conferir a chave na `api` e no `worker` (tem de responder `ok` nas duas). No terminal da VPS,
    e de novo com `-worker-1`:
    `sudo docker exec autohubs-tramita-klglnj-api-1 sh -c 'printf %s "$ENCRYPTION_KEY" | grep -Eqi "^[0-9a-f]{64}$" && echo ok'`.
    Sem `ok`, gerar outra (64 caracteres hexadecimais) no próprio cofre de senhas e colar no painel. Por comando, só uma pessoa,
    no terminal da própria máquina e fora de sessão de agente, direto para a área de transferência:
    `openssl rand -hex 32 | tr -d '\n' | clip.exe`. Depois que houver token cifrado, não gerar outra.
  - **Guardar uma cópia fora do servidor**, copiada do painel do Dokploy para o cofre de senhas. Nunca imprimir a chave no
    terminal nem colar em conversa. Se ela mudar ou se perder, os tokens não abrem. O log de erro diz
    `saved WhatsApp tokens unreadable`, e o aviso é tentado de novo por cerca de 1h20: corrigindo
    a chave nesse tempo, ele sai. Depois disso, o histórico do escritório diz "o servidor não conseguiu ler o token salvo". O convite
    por WhatsApp não tem nova tentativa (o e-mail do convite sai normalmente). Sem a chave, cada escritório cadastra o token de novo.
  - Ausente ou inválida: o sistema sobe, mas não aceita salvar token novo (erro 503). O log diz `environment variables
    missing or invalid` e, se havia token em texto puro, `saved WhatsApp tokens not all encrypted`.
  - Voltar para uma versão anterior à cifragem: o código antigo não lê o token cifrado. Os avisos por WhatsApp falham de vez
    até o token ser cadastrado de novo.
  - Durante o deploy, não cadastrar token: o worker antigo, ainda no ar por instantes, não lê o token já cifrado.
  - Backups feitos antes da cifragem guardam o token em texto puro até saírem da retenção. Para eliminar o risco, depois do deploy
    gerar, para cada escritório, um token novo no MaximizeBot, confirmar que o antigo deixou de valer e cadastrar o novo **em seguida** na tela de Notificações: aviso enviado no intervalo falha de vez.
- `EXPO_ACCESS_TOKEN` (só no `worker`) liga o push do aplicativo do cliente. Sem ele, nenhum push sai (log `Push desligado`) e o
  sino, o e-mail e o WhatsApp seguem iguais. Recusas da Apple e do Google aparecem no log como `Push não entregue`, com o código.
  Na conta do Expo, ligar **Enhanced Security for Push Notifications**: sem isso, quem tiver o token de notificação de um celular
  manda aviso a ele sem a nossa chave.
- B2, Resend e Asaas ausentes viram aviso no log (`environment variables missing or invalid`). O resto funciona.
- **Valor com `$` (ex.: chave do Asaas `$aact_...`)**: o Docker Compose trata `$` como variável e troca
  por vazio. No painel, escrever `$$aact_...` (dois cifrões) ou pôr o valor entre aspas simples. Se a
  cobrança do Asaas falhar com "não autorizado", conferir isso primeiro.

## 3. Saúde e alertas

| Endereço | Para quê | Resposta |
|---|---|---|
| `GET https://api.tramita.autohubs.com.br/health` | healthcheck do Docker (o processo está vivo) | sempre 200 se a api responde |
| `GET https://api.tramita.autohubs.com.br/health/ready` | **monitor externo** | 200 `{"status":"ok"}`; 503 com `checks` dizendo o que caiu: `database`, `redis` ou `worker` (`parado` = sem batimento há mais de 2 min) |

O worker grava um batimento a cada 30 s, no Redis e em `/tmp/worker-heartbeat`. O healthcheck do container
do worker fica *unhealthy* se o batimento passar de 2 min.

**Configurar o monitor externo** (uma vez). Usar Uptime Kuma num lugar fora desta VPS, ou um serviço como
Better Stack ou UptimeRobot:
1. Monitor HTTP em `https://api.tramita.autohubs.com.br/health/ready`, a cada 1 min, alerta se não for 200
   por 2 checagens seguidas.
2. Monitor HTTP em `https://tramita.autohubs.com.br`, a cada 1 min.
3. Alerta por WhatsApp/e-mail para o responsável.

Quem descobre o problema tem que ser o monitor, não o cliente.

## 4. Backup do Postgres

O repositório não faz backup: ele é configurado no Dokploy, no serviço do Postgres compartilhado
(`autohubs-postgres-vdplyl`, o mesmo do n8n e do fiscalhub). O banco é `db_tramita` e o usuário do app é
`tramita_user`; o Dokploy usa o superusuário `admin`.

**Configuração atual** (desde 2026-12-20, destino `autohubs-dokploy`):

| Backup  | Agenda (UTC)  | Pasta              | Manter |
|---------|---------------|--------------------|--------|
| Diário  | `30 3 * * *`  | `/tramita/diario`  | 30     |
| Semanal | `30 4 * * 0`  | `/tramita/semanal` | 12     |

- As pastas não começam com o mesmo nome de propósito: o "Keep Latest" apaga os arquivos antigos da pasta,
  e uma pasta cujo nome começa igual ao da outra (`postgres` e `postgres-semanal`) pode entrar na limpeza.
- O arquivo tem dados pessoais (CPF/CNPJ, e-mail, telefone): o bucket do destino tem que ser privado, com
  chave de aplicação só para ele. Ligar *Object Lock* ou versionamento no bucket: um backup apagado por
  engano ou por invasão continua recuperável.

### O que a restauração do Dokploy faz (testado em 2026-12-20)

- **Só restaura num banco que já existe.** Senão: `FATAL: database "..." does not exist`.
- **Os objetos voltam com dono `admin`**, não `tramita_user`. O app não consegue ler o banco restaurado
  (`permission denied for schema audit`) nem rodar migration. Depois de restaurar é obrigatório o
  **ajuste de dono** abaixo.
- **Nunca restaurar por cima do `db_tramita`.** Restaurar sempre num banco novo, conferir e só então trocar
  os nomes: uma restauração que falha no meio não pode deixar a produção pela metade.

Os comandos abaixo rodam no terminal da VPS, como `deploy`. O container do Postgres é achado por
`docker ps -qf name=autohubs-postgres-vdply`: antes do primeiro comando, confira que essa busca devolve
exatamente um ID (vazio ou mais de um dá erros confusos).

**Ajuste de dono** — troque `<BANCO>` pelo banco restaurado. Passa banco, schema `audit`, tabelas,
partições, enums e funções para `tramita_user`, numa transação. Esperado: `objetos passados para
tramita_user: <n>` e `sobrou com outro dono|0`.
```bash
PG=$(docker ps -qf name=autohubs-postgres-vdply)
docker exec -i $PG sh -c 'psql -U "$POSTGRES_USER" -d <BANCO> -v app=tramita_user -At' <<'SQL'
\set ON_ERROR_STOP on
SELECT set_config('restore.app_role', :'app', false);
BEGIN;
DO $$
DECLARE
  app text := current_setting('restore.app_role');
  r record;
  n int := 0;
BEGIN
  EXECUTE format('ALTER DATABASE %I OWNER TO %I', current_database(), app);
  EXECUTE format('ALTER SCHEMA audit OWNER TO %I', app);
  FOR r IN
    SELECT c.oid::regclass AS obj, c.relkind FROM pg_class c JOIN pg_namespace s ON s.oid = c.relnamespace
    WHERE s.nspname IN ('public', 'audit') AND c.relkind IN ('r', 'p', 'v', 'm', 'S') AND c.relowner <> app::regrole
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e')
      AND (c.relkind <> 'S' OR NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype IN ('a', 'i')))
  LOOP
    EXECUTE format('ALTER %s %s OWNER TO %I',
      CASE r.relkind WHEN 'v' THEN 'VIEW' WHEN 'm' THEN 'MATERIALIZED VIEW' WHEN 'S' THEN 'SEQUENCE' ELSE 'TABLE' END, r.obj, app);
    n := n + 1;
  END LOOP;
  FOR r IN
    SELECT t.oid::regtype AS obj, t.typtype FROM pg_type t JOIN pg_namespace s ON s.oid = t.typnamespace
    WHERE s.nspname IN ('public', 'audit') AND t.typtype IN ('e', 'd') AND t.typowner <> app::regrole
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_type'::regclass AND d.objid = t.oid AND d.deptype = 'e')
  LOOP
    EXECUTE format('ALTER %s %s OWNER TO %I', CASE r.typtype WHEN 'd' THEN 'DOMAIN' ELSE 'TYPE' END, r.obj, app);
    n := n + 1;
  END LOOP;
  FOR r IN
    SELECT p.oid::regprocedure AS obj FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
    WHERE s.nspname IN ('public', 'audit') AND p.prokind IN ('f', 'p') AND p.proowner <> app::regrole
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
  LOOP
    EXECUTE format('ALTER ROUTINE %s OWNER TO %I', r.obj, app);
    n := n + 1;
  END LOOP;
  RAISE NOTICE 'objetos passados para %: %', app, n;
END $$;
COMMIT;
SELECT 'sobrou com outro dono', count(*) FROM pg_class c JOIN pg_namespace s ON s.oid = c.relnamespace
  WHERE s.nspname IN ('public', 'audit') AND c.relkind IN ('r', 'p', 'v', 'm', 'S') AND c.relowner <> current_setting('restore.app_role')::regrole;
SQL
```

**Conferência** — roda como o usuário do app, então também prova que o ajuste de dono funcionou. Compara
as contagens com o `db_tramita` atual (se ele estiver fora do ar, mostra só o restaurado), recalcula os
hashes da trilha de auditoria e confere os gatilhos de imutabilidade. Esperado: `RESTORE_OK`.
```bash
docker exec -i -e RESTORE_DB=<BANCO> autohubs-tramita-klglnj-api-1 node - <<'EOF'
const { PrismaClient } = require('@prisma/client')
const url = new URL(process.env.DATABASE_URL); url.pathname = '/' + process.env.RESTORE_DB
const prod = new PrismaClient()
const rest = new PrismaClient({ datasourceUrl: url.toString() })
const COUNTS = `SELECT (SELECT count(*) FROM organizations) orgs, (SELECT count(*) FROM users) users,
  (SELECT count(*) FROM clients) clients, (SELECT count(*) FROM tasks) tasks,
  (SELECT count(*) FROM task_history) history, (SELECT count(*) FROM notification_logs) avisos,
  (SELECT count(*) FROM audit.events) auditoria, (SELECT count(*) FROM _prisma_migrations) migrations,
  (SELECT max("createdAt") FROM task_history) ultima_acao`
const fmt = (r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === 'bigint' ? Number(v) : v]))
async function main() {
  const [r] = await rest.$queryRawUnsafe(COUNTS)
  const p = await prod.$queryRawUnsafe(COUNTS).then(([x]) => fmt(x), () => null)
  console.table(p ? { atual: p, restaurado: fmt(r) } : { restaurado: fmt(r) })
  const chains = await rest.$queryRawUnsafe(`SELECT h.chain_key, v.ok, v.broken_seq FROM audit.chain_heads h, LATERAL audit.verify_chain(h.chain_key) v`)
  const broken = chains.filter((c) => !c.ok)
  console.log(`correntes da auditoria: ${chains.length}, quebradas: ${broken.length}`)
  const [t] = await rest.$queryRawUnsafe(`SELECT count(*) n FROM pg_trigger WHERE tgname IN ('events_no_change','chain_heads_no_delete') AND NOT tgisinternal`)
  console.log(`gatilhos de imutabilidade: ${Number(t.n)}`)
  console.log(broken.length === 0 && Number(t.n) > 0 ? 'RESTORE_OK' : 'RESTORE_FALHOU')
}
main().catch((e) => { console.error('ERRO:', e.message.split('\n').slice(-3).join(' ')); process.exitCode = 1 }).finally(() => Promise.all([prod.$disconnect(), rest.$disconnect()]))
EOF
```

### Testar a restauração (uma vez por mês, e sempre depois de mudar a configuração)

1. Criar o banco vazio:
   ```bash
   docker exec -i $(docker ps -qf name=autohubs-postgres-vdply) sh -c 'psql -U "$POSTGRES_USER" -d postgres -c "CREATE DATABASE db_tramita_restore_teste"'
   ```
2. Dokploy → serviço Postgres → *Backups* → *Restore Backup*: destino `autohubs-dokploy`, arquivo mais
   recente de `tramita/diario/`, Database Name `db_tramita_restore_teste`.
3. Ajuste de dono e conferência (acima) com `<BANCO>` = `db_tramita_restore_teste`. As contagens podem ser
   um pouco maiores no atual se o sistema foi usado depois do backup.
4. Apagar o banco de teste (conferir o nome antes do Enter):
   ```bash
   docker exec -i $(docker ps -qf name=autohubs-postgres-vdply) sh -c 'psql -U "$POSTGRES_USER" -d postgres -c "DROP DATABASE db_tramita_restore_teste"'
   ```
5. Anotar a data do teste aqui: **2026-12-20 — OK** (contagens iguais, 97 objetos ajustados, `RESTORE_OK`).

Sem um teste de restauração que funcionou, não há backup.

### Restaurar de verdade (perda ou corrupção de dados)

Tudo o que aconteceu depois do horário do backup se perde (até 24 h com o diário). Arquivos enviados ao B2
nesse intervalo continuam no bucket, mas sem registro no banco.

**Passo 1 — preparar o banco restaurado**, com a produção ainda no ar. Criar o banco vazio:

```bash
docker exec -i $(docker ps -qf name=autohubs-postgres-vdply) sh -c 'psql -U "$POSTGRES_USER" -d postgres -c "CREATE DATABASE db_tramita_restaurado"'
```

Dokploy → serviço Postgres → *Backups* → *Restore Backup*: destino `autohubs-dokploy`, o arquivo escolhido,
Database Name **`db_tramita_restaurado`**. Depois, o ajuste de dono e a conferência (acima) com `<BANCO>` =
`db_tramita_restaurado`. Só seguir com `RESTORE_OK`.

**Passo 2 — parar o app.** Dokploy → compose do Tramita: parar o `worker` e a `api`. Nada pode estar
gravando no banco antigo.

**Passo 3 — trocar os nomes**, guardando o banco atual (troque `AAAAMMDD` pela data). As duas trocas estão
numa transação: se a segunda falhar, a primeira é desfeita e o `db_tramita` continua no lugar.

```bash
docker exec -i $(docker ps -qf name=autohubs-postgres-vdply) sh -c 'psql -U "$POSTGRES_USER" -d postgres -v ON_ERROR_STOP=1' <<'SQL'
SELECT pg_terminate_backend(pid) FROM pg_stat_activity
  WHERE datname IN ('db_tramita', 'db_tramita_restaurado') AND pid <> pg_backend_pid();
BEGIN;
ALTER DATABASE db_tramita RENAME TO db_tramita_antigo_AAAAMMDD;
ALTER DATABASE db_tramita_restaurado RENAME TO db_tramita;
COMMIT;
SQL
```

Se for preciso voltar ao banco antigo depois (com a `api` e o `worker` parados de novo):

```bash
docker exec -i $(docker ps -qf name=autohubs-postgres-vdply) sh -c 'psql -U "$POSTGRES_USER" -d postgres -v ON_ERROR_STOP=1' <<'SQL'
BEGIN;
ALTER DATABASE db_tramita RENAME TO db_tramita_restaurado;
ALTER DATABASE db_tramita_antigo_AAAAMMDD RENAME TO db_tramita;
COMMIT;
SQL
```

**Passo 4 — subir.** Primeiro a `api` (as migrations rodam na subida); quando ela ficar healthy, o
`worker`. Conferir `/health/ready`, os logs (§6) e entrar no sistema.

- **Filas no Redis:** os jobs que estavam na fila (leitura de PDF, importação) continuam lá e o worker os processa
  ao subir.
- **Avisos:** os que estavam pendentes no momento do backup voltam em `pending_notices` e o worker os envia, mesmo
  que já tenham saído depois do backup: o cliente pode receber de novo. Com mais de 24 h, não saem. Para não
  reenviar nada, apagar as linhas de `pending_notices` antes de subir o `worker`.

**Passo 5 —** manter o `db_tramita_antigo_*` até ter certeza de que nada dele é necessário; só então apagá-lo.

## 5. Redis

O Redis guarda as filas (avisos, importações, convites), o rate limit e o corte de sessões (logout,
troca de senha). Configurar no serviço Redis do Dokploy:
- **Persistência:** `appendonly yes`. Sem ela, um reinício do Redis perde leituras de PDF e importações na fila, encerra
  todas as sessões (todo mundo entra de novo) e esquece os cortes de sessão recentes (um token de acesso já
  emitido volta a valer pelos minutos que lhe restam). Os avisos ficam no banco (`pending_notices`) e saem em até
  um minuto depois que o Redis volta.
- **Política de memória:** `maxmemory-policy noeviction`. Com qualquer outra política, o Redis apaga jobs da
  fila quando enche.

**Como ligar sem perder dados.** Não basta mudar o comando do serviço e reiniciar: com `appendonly yes` e sem
arquivo AOF ainda criado, o Redis **sobe vazio**, mesmo havendo `dump.rdb` (testado em 2026-12-24, Redis 7.4). Este
Redis é compartilhado: perderia também os dados dos outros sistemas. A ordem é:
1. Conferir que o serviço tem um volume em `/data` (Dokploy → Redis → Volumes). Sem volume, parar aqui. Copiar o
   comando atual do serviço, inteiro.
2. No terminal do container do Redis, com ele no ar, abrir `redis-cli --askpass` (pede a senha sem deixá-la no
   histórico) e rodar, um por vez:
   ```
   CONFIG GET dir
   INFO keyspace
   CONFIG SET appendonly yes
   CONFIG SET maxmemory-policy noeviction
   INFO persistence
   ```
   `dir` tem que ser `/data`. Guardar a saída do `INFO keyspace`: ela conta as chaves de **todos** os bancos (o
   `DBSIZE` só conta um, e os outros sistemas podem usar outro). Seguir só quando o `INFO persistence` mostrar
   `aof_enabled:1`, `aof_rewrite_in_progress:0`, `aof_rewrite_scheduled:0` e `aof_last_bgrewrite_status:ok`.
3. Só então pôr `--appendonly yes --maxmemory-policy noeviction` no comando do serviço e reiniciar. O `CONFIG SET`
   sozinho se perde no próximo reinício. **Cuidado com a senha:** manter o `--requirepass` que já estiver no comando.
   Com o campo vazio, conferir antes como o Dokploy passa a senha: um comando próprio pode substituir o padrão e
   subir o Redis **sem senha**, o que derruba o acesso de todos os sistemas.
4. Conferir: `redis-cli ping` sem senha tem que ser recusado (`NOAUTH`); `INFO keyspace` parecido com o de antes
   (chaves com prazo podem ter vencido); `/health/ready` com 200.

Desde 2026-12-19, os jobs saem sozinhos do Redis: concluídos depois de 1 dia, falhos depois de 7.

## 6. Logs

- Logs em JSON (pino) na saída do container. O Docker guarda até 5 arquivos de 10 MB por container.
- Ver os últimos erros:
  ```bash
  docker logs --since 1h autohubs-tramita-klglnj-api-1 2>&1 | grep '"level":5'
  ```
  `"level":50` é erro e `"level":60` é fatal.
- Mensagens úteis:

  | Mensagem | Significado |
  |---|---|
  | `notification not saved` | aviso **perdido**: o banco falhou logo depois da ação |
  | `notification not queued now; the worker will find it` | Redis fora; o aviso está no banco e sai na busca de cada minuto |
  | `notice not processed` | falha interna ao processar um aviso; tenta de novo até completar 24 h |
  | `notice taken over by another worker` | um worker travou por mais de 5 min e outro assumiu o aviso; nada se perde |
  | `notice dropped` | aviso descartado: conteúdo ilegível ou mais de 24 h com falha interna |
  | `queue job failed` | job que esgotou as tentativas |
  | `queue worker error` | o worker perdeu o Redis |
  | `worker heartbeat not recorded` | o worker não conseguiu gravar o batimento |
  | `audit partitions not ensured` | o worker não criou as partições da trilha de auditoria (ver §7) |
  | `audit events stranded in events_default` | há eventos da trilha fora das partições mensais (ver §7) |

## 7. Trilha de auditoria (schema `audit`)

- A trilha fica no schema `audit` do Postgres, fora do Prisma, numa tabela particionada por mês.
  **Ninguém apaga nem altera** uma linha: os gatilhos recusam `UPDATE`, `DELETE` e `TRUNCATE`.
- O worker cria as partições do mês atual e dos 3 seguintes ao subir e todo dia 1º às 4h. No log:
  `audit partitions ensured` com `created` (quantas criou; normalmente 0 ou 1).
- **`audit partitions not ensured`**: a criação desistiu, em geral porque esperou mais de 3 s por uma trava
  (uma transação longa usando a trilha). Não perde nada: a próxima subida do worker ou o próximo dia 1º tenta de
  novo, e há 3 meses de folga. Se repetir por mais de um mês, reiniciar o worker num horário calmo.
- **`audit events stranded in events_default`** (com `stranded` = quantos): eventos gravados num mês que não
  tinha partição. Eles estão salvos e encadeados normalmente, mas **aquele mês não consegue mais ganhar
  partição** enquanto essas linhas estiverem na partição padrão. Só acontece se o worker ficar mais de 3 meses
  sem criar partições. O alerta se repete a cada subida do worker e todo dia 1º até o conserto. Não tentar mover as linhas na mão (os gatilhos recusam). Abrir um chamado de
  desenvolvimento: o conserto é uma migration que cria a partição daquele mês movendo as linhas numa única
  transação, com os gatilhos considerados.
