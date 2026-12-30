#!/usr/bin/env bash
# What the CI on GitHub did, on this machine and at no cost: takes the last commit into a clean folder, without the
# .env nor anything left out of the commit, with a Postgres and a Redis of its own, all thrown away at the end.
#
#   pnpm ci:local                 only what changed since origin/main
#   pnpm ci:local all             everything
#   pnpm ci:local api web e2e mobile    the chosen parts
set -uo pipefail

# Read whole before it starts: bash reads a script as it goes, and changing branch in the middle would change it
{

ROOT=$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel) || exit 1

# Nothing of this terminal reaches the tests: a real key exported here would win over the made-up ones
if [[ ${CI_LOCAL_CLEAN:-} != 1 ]]; then
  exec env -i CI_LOCAL_CLEAN=1 HOME="$HOME" PATH="$PATH" USER="${USER:-}" TERM="${TERM:-dumb}" LANG="${LANG:-C.UTF-8}" \
    TMPDIR="${TMPDIR:-/tmp}" ${DOCKER_HOST:+DOCKER_HOST="$DOCKER_HOST"} bash "$ROOT/scripts/ci-local.sh" "$@"
fi
PARTS="api web e2e mobile"
SHARDS=3
NAME=tramita-ci-local
PG_PORT=5543
REDIS_PORT=6399

wanted=" $* "
for part in "$@"; do
  [[ " all $PARTS " == *" $part "* ]] || { echo "Parte desconhecida: $part. Use: all $PARTS"; exit 2; }
done

changed_parts() {
  local base file found=""
  base=$(git -C "$ROOT" merge-base origin/main HEAD) || { echo "$PARTS"; return; }
  while IFS= read -r file; do
    case $file in
      docs/api/*|docs/api-inventory.md) found+=" api" ;;
      apps/mobile/*) found+=" mobile" ;;
      *.md|docs/*|apps/docs/*|.github/*) ;;
      apps/web/*) found+=" web e2e" ;;
      apps/api/*) found+=" api e2e" ;;
      # Shared code, lockfile, this script: may break any of them
      *) found+=" $PARTS" ;;
    esac
  done < <(git -C "$ROOT" diff --name-only --no-renames "$base" HEAD)
  echo "$found"
}

if [[ $# -eq 0 ]]; then wanted=" $(changed_parts) "; fi
if [[ $wanted == *" all "* ]]; then wanted=" $PARTS "; fi
has() { [[ $wanted == *" $1 "* ]]; }

if [[ -n $(git -C "$ROOT" status --porcelain) ]]; then
  echo "Atenção: há mudanças fora do commit. Elas NÃO entram no teste."
fi
if [[ -z ${wanted// /} ]]; then echo "Nada a testar desde origin/main (só documentação ou nenhum commit novo)."; exit 0; fi

# One at a time: two of them would not fit in the memory of the machine
exec 9> "${TMPDIR:-/tmp}/$NAME.lock"
flock -n 9 || { echo "Já há um ci:local rodando."; exit 1; }

# The version of production, when it is installed
node=$(ls -d "$HOME"/.nvm/versions/node/v22.*/bin 2> /dev/null | sort -V | tail -n 1)
[[ -n $node ]] && PATH=$node:$PATH
export PATH CI=1

DIR=$(mktemp -d "${TMPDIR:-/tmp}/$NAME.XXXXXX") || exit 1
APP=$DIR/app
LOGS=$DIR/logs
mkdir -p "$LOGS"
failed=()

# Everything started from here, however deep: vitest and jest have workers of their own
descendants() {
  local pid
  for pid in $(pgrep -P "$1"); do echo "$pid"; descendants "$pid"; done
}

cleanup() {
  trap - EXIT INT TERM
  local left
  left=$(descendants $$)
  # shellcheck disable=SC2086
  if [[ -n $left ]]; then
    kill $left 2> /dev/null
    sleep 2
    kill -9 $left 2> /dev/null
  fi
  docker rm -fv $NAME-pg $NAME-redis > /dev/null 2>&1
  rm -rf "$APP"
  if [[ ${#failed[@]} -eq 0 ]]; then rm -rf "$DIR"; fi
}
trap cleanup EXIT
trap 'failed+=(interrompido); exit 130' INT TERM

# step <name> <command...>: output goes to a log, shown only when it fails
step() {
  local name=$1 start=$SECONDS log
  shift
  log=$LOGS/${name//[^a-zA-Z0-9]/-}.log
  # In the background and waited for: otherwise bash would only stop at the end of the step. Also keeps to the step
  # what it exports
  "$@" > "$log" 2>&1 < /dev/null 9>&- &
  if wait $!; then
    printf '  ok     %-34s %4ss\n' "$name" $((SECONDS - start))
  else
    printf '  FALHOU %-34s %4ss\n' "$name" $((SECONDS - start))
    tail -n 40 "$log" | sed 's/^/         /'
    echo "         Log inteiro: $log"
    return 1
  fi
}

# together: waits for the steps started with &, and tells whether all of them passed
pids=()
together() {
  local pid result=0
  for pid in "${pids[@]}"; do wait "$pid" || result=1; done
  pids=()
  return $result
}
stop() { failed+=("$1"); echo; echo "PAROU em: $1"; exit 1; }

url() { echo "postgresql://tramita:tramita@localhost:$PG_PORT/$1"; }
in_app() { (cd "$APP/$1" && shift && "$@"); }
sql() { docker exec $NAME-pg psql -U tramita -d postgres -v ON_ERROR_STOP=1 -qc "$1"; }

services() {
  docker rm -fv $NAME-pg $NAME-redis > /dev/null 2>&1
  docker run -d --rm --name $NAME-pg --tmpfs /var/lib/postgresql/data -p 127.0.0.1:$PG_PORT:5432 \
    -e POSTGRES_USER=tramita -e POSTGRES_PASSWORD=tramita -e POSTGRES_DB=tramita_test postgres:16-alpine || return 1
  docker run -d --rm --name $NAME-redis -p 127.0.0.1:$REDIS_PORT:6379 redis:7-alpine || return 1
  # By TCP: the first start of the image answers by socket before it is really up
  for _ in $(seq 60); do
    docker exec $NAME-pg pg_isready -h 127.0.0.1 -U tramita && docker exec $NAME-redis redis-cli ping && return 0
    sleep 1
  done
  return 1
}

migrate() {
  in_app apps/api env DATABASE_URL="$(url tramita_test)" pnpm exec prisma migrate deploy || return 1
  local i
  for i in $(seq $SHARDS); do sql "create database tramita_test_$i template tramita_test" || return 1; done
  # The scripts of the e2e only accept a name with tramita_test in it, ending in _test
  sql "create database tramita_test_e2e_test template tramita_test"
}

api_shard() {
  in_app apps/api env DATABASE_URL_TEST="$(url "tramita_test_$1")" REDIS_URL_TEST="redis://localhost:$REDIS_PORT/$1" \
    pnpm exec vitest run --shard="$1/$SHARDS" --reporter=default --reporter=blob \
    --coverage --coverage.reportsDirectory="coverage/$1" --coverage.thresholds.lines=0 --coverage.thresholds.functions=0
}

# The minimum of vitest.config.ts counts for the shards together
api_coverage() { in_app apps/api pnpm exec vitest run --merge-reports --reporter=dot --coverage; }

api_docs() {
  export DATABASE_URL_TEST REDIS_URL REDIS_URL_TEST
  DATABASE_URL_TEST=$(url tramita_test)
  REDIS_URL=redis://localhost:$REDIS_PORT/9
  REDIS_URL_TEST=$REDIS_URL
  in_app . pnpm --filter api audit:routes && in_app . pnpm --filter api docs:api || return 1
  in_app . git diff --exit-code docs/api docs/api-inventory.md && return 0
  echo "Documentação da API desatualizada: pnpm --filter api audit:routes && pnpm --filter api docs:api, e commitar docs/"
  return 1
}

# Made-up keys and secrets, only for this folder
e2e_env() {
  local private public
  private=$(openssl genrsa 2048 2> /dev/null) || return 1
  public=$(openssl rsa -pubout 2> /dev/null <<< "$private") || return 1
  cat > "$APP/.env" <<EOF
DATABASE_URL=$(url tramita_test_e2e_test)
DATABASE_URL_TEST=$(url tramita_test_e2e_test)
REDIS_URL=redis://localhost:$REDIS_PORT/10
REDIS_URL_E2E=redis://localhost:$REDIS_PORT/10
JWT_PRIVATE_KEY=${private//$'\n'/\\n}
JWT_PUBLIC_KEY=${public//$'\n'/\\n}
ASAAS_API_KEY=ci-dummy
ASAAS_BASE_URL=https://api-sandbox.asaas.com/v3
ASAAS_WEBHOOK_SECRET=ci-dummy
B2_KEY_ID=ci-dummy
B2_APP_KEY=ci-dummy
B2_BUCKET_NAME=tramita-ci
B2_BUCKET_REGION=us-west-004
B2_ENDPOINT=https://s3.us-west-004.backblazeb2.com
PORT=3001
NODE_ENV=test
APP_URL=http://localhost:5173
MASTER_EMAIL=master@autohubs.com.br
MASTER_PASSWORD=Master@AutoHubs2025
RESEND_API_KEY=ci-dummy
EMAIL_FROM=Tramita <notificacoes@autohubs.com.br>
ENCRYPTION_KEY=$(openssl rand -hex 32)
VITE_API_URL=http://localhost:3001
EOF
}
e2e() { in_app . pnpm --filter web exec playwright install chromium && in_app . pnpm --filter web test:e2e --reporter=list; }

started=$SECONDS
echo "Commit $(git -C "$ROOT" log -1 --format='%h %s')"
echo "Partes:$(for p in $PARTS; do has "$p" && printf ' %s' "$p"; done), Node $(node --version)"

step "copia limpa do commit" git clone -q --shared "$ROOT" "$APP" || stop "cópia"

root=false
if has api || has web || has e2e; then root=true; fi
if $root; then
  step "instalar (sistema)" in_app . pnpm install --frozen-lockfile --prefer-offline || stop "instalação"
  step "prisma client" in_app apps/api pnpm exec prisma generate || stop "prisma"
fi
if has mobile; then step "instalar (aplicativo)" in_app apps/mobile pnpm install --frozen-lockfile --prefer-offline || stop "instalação do aplicativo"; fi
if $root; then
  step "postgres e redis" services || stop "postgres e redis"
  step "migrations" migrate || stop "migrations"
fi

if has api; then
  step "tipos da API" in_app apps/api pnpm exec tsc --noEmit & pids+=($!)
  step "tipos dos scripts da API" in_app apps/api pnpm exec tsc -p tsconfig.scripts.json & pids+=($!)
fi
if has web; then step "tipos do web" in_app apps/web pnpm exec tsc -b --noEmit & pids+=($!); fi
if has mobile; then step "tipos do aplicativo" in_app apps/mobile pnpm typecheck & pids+=($!); fi
if $root; then step "regras compartilhadas" in_app . pnpm --filter @tramita/shared test & pids+=($!); fi
together || failed+=("tipos e regras")

if has api; then
  for i in $(seq $SHARDS); do step "testes da API $i de $SHARDS" api_shard "$i" & pids+=($!); done
  if together; then step "cobertura da API (minimo 80%)" api_coverage || failed+=("cobertura da API"); else failed+=("testes da API"); fi
fi
# The inventory also tells which screens use each route
if has api || has web; then step "documentacao da API em dia" api_docs || failed+=("documentação da API"); fi
if has web; then step "testes do web" in_app . pnpm --filter web test & pids+=($!); fi
if has mobile; then step "testes do aplicativo" in_app apps/mobile pnpm test --maxWorkers=3 & pids+=($!); fi
together || failed+=("testes do web ou do aplicativo")
if has mobile; then
  step "pacote do aplicativo" in_app apps/mobile env EXPO_PUBLIC_API_URL=https://api.exemplo.com.br \
    pnpm exec expo export --platform all --output-dir "$APP/.export" || failed+=("pacote do aplicativo")
fi
if has e2e; then
  if step "ambiente das telas" e2e_env; then step "testes de tela (e2e)" e2e || failed+=("testes de tela"); else failed+=("ambiente das telas"); fi
fi

echo
if [[ ${#failed[@]} -gt 0 ]]; then
  printf 'FALHOU em %ss:' $((SECONDS - started)); printf ' [%s]' "${failed[@]}"; echo; exit 1
fi
echo "TUDO CERTO em $((SECONDS - started))s."
exit 0
}
