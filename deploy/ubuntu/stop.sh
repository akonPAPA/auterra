#!/usr/bin/env bash
# Stop AUTERRA app services; PostgreSQL kept running unless --all is passed.
set -euo pipefail
if [[ "${EUID}" -ne 0 ]]; then echo "Run as root: sudo bash $0" >&2; exit 1; fi
APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
systemctl stop auterra-portal auterra-brain auterra-vision auterra-keycloak || true
if [[ -f /etc/auterra/n8n.env ]] && command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
  docker compose -f "$APP_DIR/infra/brain/n8n-queue.compose.yml" --env-file /etc/auterra/n8n.env stop || true
fi
if [[ "${1:-}" == "--all" ]]; then systemctl stop postgresql || true; fi
echo "Stopped AUTERRA services (PostgreSQL left running unless --all)."
