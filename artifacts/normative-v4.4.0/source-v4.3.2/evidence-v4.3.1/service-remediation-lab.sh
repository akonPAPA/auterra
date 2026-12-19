set -u
P=$L/pg; D=$(mktemp -d); PW=$(mktemp); chmod 600 "$PW"; python -c 'import secrets;print(secrets.token_hex(16))' > "$PW"; export PGPASSWORD=$(cat "$PW")
"$P/bin/initdb" -D "$D" --auth-local=trust --auth-host=scram-sha-256 --pwfile="$PW" --no-locale -E UTF8 > "$E/pg-init.log" 2>&1 || exit 1; rm "$PW"
"$P/bin/pg_ctl" -D "$D" -l "$D/server.log" -o "-c unix_socket_directories='' -h 127.0.0.1 -p 55433" start || exit 1
trap '"$P/bin/pg_ctl" -D "$D" stop -m fast >/dev/null 2>&1; rm -rf "$D"' EXIT
sed 's/port=55432/port=55433/g' output/g1-check/pg_cli.py > "$L/pg_cli.py"
pass=$(python -c 'import secrets;print(secrets.token_hex(16))')
printf "CREATE ROLE medusa_lab LOGIN PASSWORD '%s'; CREATE DATABASE medusa_lab OWNER medusa_lab; CREATE ROLE n8n_lab LOGIN PASSWORD '%s'; CREATE DATABASE n8n_lab OWNER n8n_lab;" "$pass" "$pass" | python "$L/pg_cli.py" -d postgres > "$E/pg-create.log" 2>&1 || exit 1
cd "$L/medusa"
cat > medusa-config.js <<'JS'
const { defineConfig } = require("@medusajs/framework/utils");
module.exports = defineConfig({admin:{disable:true},projectConfig:{databaseUrl:process.env.DATABASE_URL,http:{storeCors:"http://127.0.0.1:59000",adminCors:"http://127.0.0.1:59000",authCors:"http://127.0.0.1:59000",jwtSecret:process.env.JWT_SECRET,cookieSecret:process.env.COOKIE_SECRET}}});
JS
export DATABASE_URL="postgres://medusa_lab:$pass@127.0.0.1:55433/medusa_lab" JWT_SECRET=$(python -c 'import secrets;print(secrets.token_hex(32))') COOKIE_SECRET=$(python -c 'import secrets;print(secrets.token_hex(32))') MEDUSA_DISABLE_TELEMETRY=true
(timeout 60 ./node_modules/.bin/medusa db:migrate > "$E/medusa-migrate.log" 2>&1; echo $? > "$E/medusa-migrate.exit"; if [ "$(cat "$E/medusa-migrate.exit")" = 0 ]; then timeout 40 ./node_modules/.bin/medusa start --host 127.0.0.1 --port 59000 > "$E/medusa-runtime.log" 2>&1 & p=$!; for i in $(seq 1 25); do curl --noproxy '*' -fsS --max-time 2 http://127.0.0.1:59000/health > "$E/medusa-health.log" 2>/dev/null && { echo PASS >> "$E/medusa-health.log"; break; }; sleep 1; done; kill "$p" 2>/dev/null || true; fi) &
m=$!
cd "$L/n8n"
export DB_TYPE=postgresdb DB_POSTGRESDB_HOST=127.0.0.1 DB_POSTGRESDB_PORT=55433 DB_POSTGRESDB_DATABASE=n8n_lab DB_POSTGRESDB_USER=n8n_lab DB_POSTGRESDB_PASSWORD="$pass" N8N_USER_FOLDER="$L/n8n-data" N8N_DIAGNOSTICS_ENABLED=false N8N_VERSION_NOTIFICATIONS_ENABLED=false N8N_TEMPLATES_ENABLED=false N8N_ENCRYPTION_KEY=$(python -c 'import secrets;print(secrets.token_hex(32))') N8N_RUNNERS_ENABLED=false
cat > "$L/workflow.json" <<'JSON'
{"id":"G1LabWF0001","name":"synthetic","active":false,"nodes":[{"id":"start","name":"Manual","type":"n8n-nodes-base.manualTrigger","typeVersion":1,"position":[0,0],"parameters":{}},{"id":"set","name":"Set","type":"n8n-nodes-base.set","typeVersion":2,"position":[200,0],"parameters":{"values":{"number":[{"name":"value","value":42}]}}}],"connections":{"Manual":{"main":[[{"node":"Set","type":"main","index":0}]]}},"settings":{}}
JSON
timeout 45 ./node_modules/.bin/n8n import:workflow --input="$L/workflow.json" > "$E/n8n-import.log" 2>&1; echo $? > "$E/n8n-import.exit"
if [ "$(cat "$E/n8n-import.exit")" = 0 ]; then timeout 40 ./node_modules/.bin/n8n execute --id=G1LabWF0001 > "$E/n8n-execute.log" 2>&1; echo $? > "$E/n8n-execute.exit"; fi
wait "$m"
