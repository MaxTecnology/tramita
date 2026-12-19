#!/bin/sh
set -e
# Only the API container migrates (RUN_MIGRATIONS=false on the worker, set in docker-compose.prod.yml):
# two containers migrating at the same deploy race for the lock and both crash-loop if one fails
if [ "${RUN_MIGRATIONS:-true}" = "true" ]; then
  echo "Aplicando migrations..."
  node ./node_modules/prisma/build/index.js migrate deploy
fi
exec "$@"
