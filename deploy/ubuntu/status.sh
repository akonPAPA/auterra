#!/usr/bin/env bash
# Read-only status snapshot for AUTERRA Ubuntu services.
set -u
for unit in postgresql ssh auterra-keycloak auterra-brain auterra-portal auterra-vision; do
  printf '%-22s %s\n' "$unit" "$(systemctl is-active "$unit" 2>/dev/null || true)"
done
echo '--- loopback listeners ---'
ss -ltnp 2>/dev/null | grep -E ':(3100|8090|8080|8110|5678|5681|55433)\b' || true
echo '--- health ---'
curl -fsS --max-time 3 http://127.0.0.1:3100/healthz 2>/dev/null && echo || echo 'portal health unavailable'
curl -fsS --max-time 3 http://127.0.0.1:8090/healthz 2>/dev/null && echo || echo 'brain health unavailable'
curl -fsS --max-time 3 http://127.0.0.1:8080/realms/auterra-corporate/.well-known/openid-configuration >/dev/null 2>&1 && echo 'keycloak corporate discovery: OK' || echo 'keycloak corporate discovery: unavailable'
if [[ -f /etc/auterra/brain.env ]]; then grep -q '^AUTERRA_BRAIN_INFERENCE_ENABLED=true' /etc/auterra/brain.env && echo 'inference env flag: ON' || echo 'inference env flag: OFF'; fi
