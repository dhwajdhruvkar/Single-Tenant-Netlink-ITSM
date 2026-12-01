#!/bin/sh
# Picks what this container runs. The same image serves both roles; configuration comes only from the environment.
#   APP_ROLE=web     the Next.js server (default)
#   APP_ROLE=worker  the background job worker (schedules, notifications, email, SLA sweeps, intake)
# Database migrations are NOT run here: they use a different, more privileged database role and run as a separate one-shot (the `migrate` image target).
set -eu
case "${APP_ROLE:-web}" in
  web)    exec node server.js ;;
  worker) exec node worker.js ;;
  *)      echo "APP_ROLE must be 'web' or 'worker' (got: '${APP_ROLE}')" >&2; exit 64 ;;
esac
