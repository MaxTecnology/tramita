# Operação em produção — Tramita

Para quem opera a VPS (Dokploy). Os comandos rodam no **host da VPS**. O banco não é acessado
diretamente: tudo passa pelo container da API (`autohubs-tramita-klglnj-api-1`) ou pelo painel do Dokploy.

## 1. Deploy

- O deploy é feito pelo Dokploy a partir do repositório. O `docker-compose.prod.yml` define `api`, `worker`, `web`, `site` e `docs`.
  Postgres e Redis são serviços do próprio Dokploy, fora deste compose.
- **Migrations rodam sozinhas** quando o container da `api` sobe (`apps/api/entrypoint.sh`). O `worker` não
  migra (`RUN_MIGRATIONS=false`). Conferir no log da api: `Aplicando migrations...` seguido de
  `All migrations have been successfully applied` ou `No pending migrations to apply`.
- **Antes de um deploy com migration**: rodar o backup manual do Postgres no Dokploy (§4) e as checagens
  que a entrega pedir (ex.: contar linhas de tabelas que ganham índice). Fazer o deploy em horário de pouco uso:
  as migrations esperam no máximo 10 s por trava de tabela e desistem se não conseguirem.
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
  Enquanto a api não sobe, os jobs (avisos, leitura de PDF, importação) esperam no Redis: nada se perde, só atrasa.
  Migration que passe de ~150 s (60 s de `start_period` + 3 checagens de 30 s) faz a api ser marcada unhealthy e o
  deploy falhar mesmo dando certo no banco: para migration longa, subir o `start_period` antes.
  Migrations deste projeto são sempre aditivas: voltar o código para a versão anterior funciona sem desfazer a migration.
- Desligamento: no deploy, a api espera até 10 s pelas requisições em andamento e o worker até 25 s pelos
  jobs em andamento (`stop_grace_period` 15 s / 30 s).
- Limites de memória: api 1 GB e worker 1,5 GB. Antes do primeiro deploy com limite, e de tempos em tempos, conferir o uso real:
  ```bash
  docker stats --no-stream | grep tramita
  ```
  Se a api ou o worker passarem de ~70 % do limite, aumentar em `deploy.resources.limits.memory`.

## 2. Variáveis de ambiente (painel do Dokploy)

- A api não sobe sem `DATABASE_URL`, `REDIS_URL`, `JWT_PRIVATE_KEY` e `JWT_PUBLIC_KEY`. O worker não sobe sem
  `DATABASE_URL` e `REDIS_URL`. O log diz qual variável falta, só o nome.
- B2, Resend e Asaas ausentes viram aviso no log (`environment variables missing`). O resto funciona.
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
2. Monitor HTTP em `https://app.tramita.autohubs.com.br`, a cada 1 min.
3. Alerta por WhatsApp/e-mail para o responsável.

Quem descobre o problema tem que ser o monitor, não o cliente.

## 4. Backup do Postgres

O repositório não faz backup: ele é configurado no Dokploy, no serviço do Postgres.

**Configurar** (uma vez):
1. Dokploy → *Settings → Destinations*: criar um destino S3 apontando para um **bucket B2 separado** do de
   arquivos (ex.: `tramita-backups`), com chave de aplicação própria, só para esse bucket.
2. Dokploy → serviço Postgres → *Backups*: diário (ex.: 3h), banco `tramita`, destino acima, manter
   30 cópias.
3. No B2, ligar *Object Lock* ou versionamento no bucket de backup: um backup apagado por engano ou por
   invasão continua recuperável.

**Testar a restauração** (uma vez por mês, e sempre depois de mudar a configuração):
1. Baixar o backup mais recente do B2 (`.sql.gz`).
2. Subir um Postgres descartável e restaurar:
   ```bash
   docker run -d --name pg-restore-test -e POSTGRES_PASSWORD=teste postgres:16-alpine
   sleep 5
   gunzip -c backup.sql.gz | docker exec -i pg-restore-test psql -U postgres
   docker exec pg-restore-test psql -U postgres -d tramita -c "select count(*) from organizations; select count(*) from tasks; select max(\"createdAt\") from tasks;"
   docker rm -f pg-restore-test
   ```
   Usar a mesma versão maior do Postgres de produção.
3. Conferir se as contagens batem com o esperado e se a data mais recente é a do dia do backup. Anotar a
   data do teste.

Sem um teste de restauração que funcionou, não há backup.

## 5. Redis

O Redis guarda as filas (avisos, importações, convites), o rate limit e o corte de sessões (logout,
troca de senha). Configurar no serviço Redis do Dokploy:
- **Persistência:** `appendonly yes`. Sem ela, um reinício do Redis perde os avisos na fila e os cortes de sessão.
- **Política de memória:** `maxmemory-policy noeviction`. Com qualquer outra política, o Redis apaga jobs da
  fila quando enche.

Comando do serviço, se o Dokploy pedir: `redis-server --appendonly yes --maxmemory-policy noeviction`.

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
  | `notification not queued` | aviso perdido porque o Redis estava fora |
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
