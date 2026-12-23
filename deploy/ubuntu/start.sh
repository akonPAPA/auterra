#!/usr/bin/env bash
# Start AUTERRA Ubuntu services. Default remains inference DISABLED.
set -euo pipefail
if [[ "${EUID}" -ne 0 ]]; then echo "Run as root: sudo bash $0" >&2; exit 1; fi
APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
systemctl start postgresql
systemctl start auterra-keycloak auterra-brain auterra-portal auterra-vision
if [[ -f /etc/auterra/n8n.env ]] && command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
  docker compose -f "$APP_DIR/infra/brain/n8n-queue.compose.yml" --env-file /etc/auterra/n8n.env up -d || true
fi
sleep 2
bash "$APP_DIR/scripts/linux/status.sh" || true
echo "Portal: http://127.0.0.1:3100  (use SSH tunnel from your laptop)"
