# Operação em produção — Tramita

Para quem opera a VPS (Dokploy). Os comandos rodam no **host da VPS**. O banco não é acessado
diretamente: tudo passa pelo container da API (`autohubs-tramita-klglnj-api-1`) ou pelo painel do Dokploy.

## 1. Deploy

- O deploy é feito pelo Dokploy a partir do repositório. O `docker-compose.prod.yml` define `api`, `worker`, `web`, `site` e `docs`.
  Postgres e Redis são serviços do próprio Dokploy, fora deste compose.
- **Migrations rodam sozinhas** quando o container da `api` sobe (`apps/api/entrypoint.sh`). O `worker` não
  migra (`RUN_MIGRATIONS=false`). Conferir no log da api: `Aplicando migrations...` seguido de
  `All migrations have been successfully applied` ou `No pending migrations to apply`.
- **Se a migration falhar**, a api não sobe e entra em reinício. O banco fica no estado anterior, porque cada
  migration roda numa transação. Ver o erro no log da api, corrigir e subir de novo.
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
