#!/bin/sh
set -eu

runtime_config=$(node services/pilot-api/src/render-runtime-env.mjs)
export DATABASE_URL="${runtime_config%% *}"
export VAULT_KEY_HEX="${runtime_config#* }"
export RENCASH_ORIGIN="${RENCASH_ORIGIN:-$RENDER_EXTERNAL_URL}"
export RENCASH_LISTEN_HOST=0.0.0.0
unset DATABASE_OWNER_URL DATABASE_RUNTIME_PASSWORD VAULT_KEY_BASE64

exec node services/pilot-api/src/launch.mjs
