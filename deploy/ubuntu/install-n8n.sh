#!/usr/bin/env bash
# Optional AUTERRA native n8n Queue Mode (main + worker concurrency=5 + Valkey + PostgreSQL) via Docker Compose.
set -euo pipefail
if [[ "${EUID}" -ne 0 ]]; then echo "Run as root: sudo bash install-n8n.sh" >&2; exit 1; fi
BUNDLE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="${AUTERRA_DIR:-/opt/auterra}"
ENV_DIR="/etc/auterra"
source "$ENV_DIR/app.env"

if ! command -v docker >/dev/null 2>&1; then
  echo "Docker not found; installing docker.io and compose plugin..."
  apt-get update -y
  apt-get install -y docker.io || true
  apt-get install -y docker-compose-v2 || apt-get install -y docker-compose-plugin || apt-get install -y docker-compose || true
  systemctl enable --now docker || true
fi
if ! command -v docker >/dev/null 2>&1; then echo "Docker is unavailable; install Docker and rerun this script." >&2; exit 1; fi
if ! docker compose version >/dev/null 2>&1; then echo "Docker Compose v2 is unavailable; install plugin and rerun." >&2; exit 1; fi

cat > "$ENV_DIR/n8n.env" <<EOF
N8N_DB_PASSWORD=${N8N_DB_PASSWORD}
N8N_ENCRYPTION_KEY=${N8N_ENCRYPTION_KEY}
EOF
chmod 600 "$ENV_DIR/n8n.env"
mkdir -p "$APP_DIR/scripts/linux"
cp -f "$BUNDLE_DIR/n8n-compose.yml" "$APP_DIR/scripts/linux/n8n-compose.yml"
cp -f "$BUNDLE_DIR/setup_n8n_owner.py" "$APP_DIR/scripts/linux/setup_n8n_owner.py"

echo "Starting n8n Queue Mode containers..."
docker compose -f "$APP_DIR/scripts/linux/n8n-compose.yml" --env-file "$ENV_DIR/n8n.env" up -d
echo "Waiting for n8n REST API..."
for i in $(seq 1 90); do
  if curl -fsS --max-time 3 http://127.0.0.1:5678/rest/settings >/dev/null 2>&1; then break; fi
  sleep 2
done
"$APP_DIR/.venv/bin/python" "$APP_DIR/scripts/linux/setup_n8n_owner.py"
systemctl restart auterra-portal
echo "n8n Queue Mode started at http://127.0.0.1:5678 (portal single-auth launcher will use /etc/auterra/n8n-owner.json)."
echo "If the admin/owner password was previously set differently, remove the n8n volumes and rerun this script."
