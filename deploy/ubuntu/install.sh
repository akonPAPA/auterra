#!/usr/bin/env bash
# AUTERRA Ubuntu 26 LTS preflight installer (core: PostgreSQL + Keycloak + Brain + Portal + Vision).
# Run as root from the extracted bundle directory: bash install.sh
set -euo pipefail
if [[ "${EUID}" -ne 0 ]]; then echo "Run as root: sudo bash install.sh" >&2; exit 1; fi
BUNDLE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="${AUTERRA_DIR:-/opt/auterra}"
BRANCH="${AUTERRA_BRANCH:-release/local-preflight}"
REPO_URL="${AUTERRA_REPO_URL:-https://github.com/akonpAPA/auterra.git}"
ENV_DIR="/etc/auterra"
STATE_DIR="/var/lib/auterra"
source "$BUNDLE_DIR/secrets/app.env"

echo "[1/8] Installing packages..."
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y python3 python3-venv python3-pip postgresql postgresql-contrib curl git openssh-server ca-certificates unzip tar
apt-get install -y openjdk-21-jre-headless || apt-get install -y default-jre-headless

echo "[2/8] Fetching AUTERRA repository ($BRANCH)..."
if [[ -d "$APP_DIR/.git" ]]; then
  git -C "$APP_DIR" fetch origin
  git -C "$APP_DIR" checkout "$BRANCH"
  git -C "$APP_DIR" pull --ff-only origin "$BRANCH"
else
  mkdir -p "$(dirname "$APP_DIR")"
  git clone --branch "$BRANCH" "$REPO_URL" "$APP_DIR"
fi
# Ship the built corporate-web SPA in the bundle (the server does not need Node/npm for the portal UI).
if [[ -d "$BUNDLE_DIR/web-dist" ]]; then
  mkdir -p "$APP_DIR/apps/corporate-web/dist"
  cp -R "$BUNDLE_DIR/web-dist/." "$APP_DIR/apps/corporate-web/dist/"
fi
mkdir -p "$APP_DIR/scripts/linux"
cp -f "$BUNDLE_DIR"/install.sh "$BUNDLE_DIR"/install-n8n.sh "$BUNDLE_DIR"/create_test_user.py "$BUNDLE_DIR"/start.sh "$BUNDLE_DIR"/stop.sh "$BUNDLE_DIR"/status.sh "$BUNDLE_DIR"/setup_n8n_owner.py "$BUNDLE_DIR"/n8n-compose.yml "$APP_DIR/scripts/linux/" 2>/dev/null || true

echo "[3/8] Creating user/directories and installing SSH public key..."
id -u auterra >/dev/null 2>&1 || useradd --system --home-dir "$STATE_DIR" --shell /usr/sbin/nologin auterra
mkdir -p "$STATE_DIR/brain/documents" "$STATE_DIR/portal" "$STATE_DIR/vision" "$ENV_DIR"
chown -R auterra:auterra "$STATE_DIR"
chmod 750 "$STATE_DIR"
mkdir -p /root/.ssh && chmod 700 /root/.ssh
AUTH_KEYS=/root/.ssh/authorized_keys
PUBKEY="$(cat "$BUNDLE_DIR/secrets/auterra_server_ed25519.pubkey")"
touch "$AUTH_KEYS"; chmod 600 "$AUTH_KEYS"
grep -Fq "$PUBKEY" "$AUTH_KEYS" || echo "$PUBKEY" >> "$AUTH_KEYS"

echo "[4/8] PostgreSQL role/database..."
systemctl enable --now postgresql
runuser -u postgres -- psql -v ON_ERROR_STOP=1 -c "DO \$\$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='auterra') THEN CREATE ROLE auterra LOGIN PASSWORD '${AUTERRA_DB_PASSWORD}'; ELSE ALTER ROLE auterra WITH LOGIN PASSWORD '${AUTERRA_DB_PASSWORD}'; END IF; END \$\$;"
if ! runuser -u postgres -- psql -tAc "SELECT 1 FROM pg_database WHERE datname='auterra_brain'" | grep -q 1; then
  runuser -u postgres -- createdb -O auterra auterra_brain
fi
runuser -u postgres -- psql -d auterra_brain -v ON_ERROR_STOP=1 -c "ALTER SCHEMA public OWNER TO auterra;"

echo "[5/8] Python virtualenv and application dependencies..."
python3 -m venv "$APP_DIR/.venv"
"$APP_DIR/.venv/bin/python" -m pip install -U pip wheel
"$APP_DIR/.venv/bin/pip" install -e "$APP_DIR/apps/brain" -e "$APP_DIR/apps/corporate-portal" -e "$APP_DIR/apps/vision-gateway"

echo "[6/8] Keycloak 26.4.0 native distribution and corporate realm render..."
KC_DIR="$APP_DIR/keycloak"
if [[ ! -x "$KC_DIR/bin/kc.sh" ]]; then
  KC_TAR="/tmp/keycloak-26.4.0.tar.gz"
  curl -fL --retry 4 -o "$KC_TAR" "https://github.com/keycloak/keycloak/releases/download/26.4.0/keycloak-26.4.0.tar.gz"
  mkdir -p "$KC_DIR"
  tar -xzf "$KC_TAR" -C "$KC_DIR" --strip-components=1
  rm -f "$KC_TAR"
fi
mkdir -p "$KC_DIR/data/import"
chown -R auterra:auterra "$KC_DIR"
python3 - "$APP_DIR/infra/keycloak/corporate-realm.json" "$KC_DIR/data/import/corporate-realm.json" "${CORPORATE_CLIENT_SECRET}" <<'PY'
import json, sys
src, dst, secret = sys.argv[1:4]
text = open(src, encoding='utf-8').read().replace('__CORPORATE_CLIENT_SECRET__', secret)
r = json.loads(text)
r['sslRequired'] = 'none'  # local loopback HTTP; terminate TLS at reverse proxy/Cloudflare before public exposure
r['enabled'] = True
json.dump(r, open(dst, 'w', encoding='utf-8'), ensure_ascii=False, indent=2)
PY
chown auterra:auterra "$KC_DIR/data/import/corporate-realm.json"

echo "[7/8] Writing env files and systemd units..."
install -d -m 750 -g auterra "$ENV_DIR"
cat > "$ENV_DIR/keycloak.env" <<EOF
KC_BOOTSTRAP_ADMIN_USERNAME=${KEYCLOAK_ADMIN}
KC_BOOTSTRAP_ADMIN_PASSWORD=${KEYCLOAK_ADMIN_PASSWORD}
KC_DB=dev-file
KC_HEALTH_ENABLED=true
KC_LOG_LEVEL=INFO
EOF
cat > "$ENV_DIR/brain.env" <<EOF
AUTERRA_BRAIN_DATABASE_URL=postgresql://auterra:${AUTERRA_DB_PASSWORD}@127.0.0.1:5432/auterra_brain
AUTERRA_BRAIN_HOST=127.0.0.1
AUTERRA_BRAIN_PORT=8090
AUTERRA_BRAIN_DOCUMENTS_DIR=${STATE_DIR}/brain/documents
AUTERRA_BRAIN_OIDC_ISSUER=http://127.0.0.1:8080/realms/auterra-corporate
AUTERRA_BRAIN_OIDC_AUDIENCE=auterra-corporate-portal
AUTERRA_BRAIN_INFERENCE_ENABLED=false
AUTERRA_BRAIN_RATE_LIMIT_PER_MINUTE=600
AUTERRA_BRAIN_MAX_BODY_BYTES=41943040
PYTHONDONTWRITEBYTECODE=1
EOF
cat > "$ENV_DIR/portal.env" <<EOF
AUTERRA_PORTAL_OIDC_ISSUER=http://127.0.0.1:8080/realms/auterra-corporate
AUTERRA_PORTAL_CLIENT_ID=auterra-corporate-portal
AUTERRA_PORTAL_CLIENT_SECRET=${CORPORATE_CLIENT_SECRET}
AUTERRA_PORTAL_REDIRECT_URI=http://127.0.0.1:3100/auth/callback
AUTERRA_PORTAL_COOKIE_SECURE=false
AUTERRA_PORTAL_HOST=127.0.0.1
AUTERRA_PORTAL_PORT=3100
AUTERRA_PORTAL_DATA_DIR=${STATE_DIR}/portal
AUTERRA_PORTAL_SESSION_TTL=3600
AUTERRA_BRAIN_URL=http://127.0.0.1:8090
AUTERRA_BRAIN_HTTP_TIMEOUT=60
AUTERRA_VISION_URL=http://127.0.0.1:8110
AUTERRA_VISION_TOKEN=${VISION_TOKEN}
AUTERRA_N8N_DATABASE_URL=postgresql://n8n:${N8N_DB_PASSWORD}@127.0.0.1:55433/n8n
AUTERRA_N8N_OWNER_FILE=${ENV_DIR}/n8n-owner.json
PYTHONDONTWRITEBYTECODE=1
EOF
cat > "$ENV_DIR/vision.env" <<EOF
AUTERRA_VISION_TOKEN=${VISION_TOKEN}
AUTERRA_VISION_DB=${STATE_DIR}/vision/vision.sqlite3
AUTERRA_VISION_ALLOWED_CAMERAS=gate,yard
AUTERRA_VISION_HOST=127.0.0.1
AUTERRA_VISION_PORT=8110
PYTHONDONTWRITEBYTECODE=1
EOF
chmod 600 "$ENV_DIR"/*.env

cat > /etc/systemd/system/auterra-keycloak.service <<EOF
[Unit]
Description=AUTERRA Keycloak corporate identity provider
After=network.target
[Service]
Type=simple
User=auterra
Group=auterra
WorkingDirectory=${KC_DIR}
EnvironmentFile=${ENV_DIR}/keycloak.env
ExecStart=${KC_DIR}/bin/kc.sh start-dev --import-realm --http-port=8080 --http-host=127.0.0.1 --hostname=http://127.0.0.1:8080
Restart=on-failure
RestartSec=5
[Install]
WantedBy=multi-user.target
EOF
cat > /etc/systemd/system/auterra-brain.service <<EOF
[Unit]
Description=AUTERRA Corporate Brain
After=network.target postgresql.service
[Service]
Type=simple
User=auterra
Group=auterra
WorkingDirectory=${APP_DIR}/apps/brain
EnvironmentFile=${ENV_DIR}/brain.env
ExecStart=${APP_DIR}/.venv/bin/python -m auterra_brain
Restart=on-failure
RestartSec=5
[Install]
WantedBy=multi-user.target
EOF
cat > /etc/systemd/system/auterra-portal.service <<EOF
[Unit]
Description=AUTERRA Corporate Portal
After=network.target auterra-brain.service
Wants=auterra-brain.service
[Service]
Type=simple
User=auterra
Group=auterra
WorkingDirectory=${APP_DIR}/apps/corporate-portal
EnvironmentFile=${ENV_DIR}/portal.env
ExecStart=${APP_DIR}/.venv/bin/python -m auterra_portal
Restart=on-failure
RestartSec=5
[Install]
WantedBy=multi-user.target
EOF
cat > /etc/systemd/system/auterra-vision.service <<EOF
[Unit]
Description=AUTERRA Vision Gateway
After=network.target
[Service]
Type=simple
User=auterra
Group=auterra
WorkingDirectory=${APP_DIR}/apps/vision-gateway
EnvironmentFile=${ENV_DIR}/vision.env
ExecStart=${APP_DIR}/.venv/bin/python -m auterra_vision
Restart=on-failure
RestartSec=5
[Install]
WantedBy=multi-user.target
EOF

# Make scripts available on host for later n8n install
cp -f "$BUNDLE_DIR"/install-n8n.sh "$BUNDLE_DIR"/start.sh "$BUNDLE_DIR"/stop.sh "$BUNDLE_DIR"/status.sh "$BUNDLE_DIR"/create_test_user.py "$BUNDLE_DIR"/setup_n8n_owner.py "$BUNDLE_DIR"/n8n-compose.yml "$APP_DIR/scripts/linux/" 2>/dev/null || true
chmod +x "$APP_DIR"/scripts/linux/*.sh 2>/dev/null || true
cp -f "$BUNDLE_DIR/secrets/app.env" "$ENV_DIR/app.env"; chmod 600 "$ENV_DIR/app.env"

echo "[8/8] Enabling and starting services..."
systemctl daemon-reload
systemctl enable --now ssh
systemctl enable auterra-keycloak auterra-brain auterra-portal auterra-vision
systemctl restart auterra-keycloak auterra-brain auterra-portal auterra-vision
echo "Waiting for Keycloak corporate discovery..."
for i in $(seq 1 120); do
  if curl -fsS --max-time 3 http://127.0.0.1:8080/realms/auterra-corporate/.well-known/openid-configuration >/dev/null 2>&1; then break; fi
  sleep 2
done
if ! curl -fsS --max-time 3 http://127.0.0.1:8080/realms/auterra-corporate/.well-known/openid-configuration >/dev/null 2>&1; then
  echo "Keycloak did not become ready. Check: journalctl -u auterra-keycloak -n 100 --no-pager" >&2
  exit 1
fi
# Create local QA CEO user (password from bundle; never printed)
"$APP_DIR/.venv/bin/python" "$BUNDLE_DIR/create_test_user.py" || echo "WARN: create_test_user.py failed; see output above"
echo "Waiting for Portal/Brain/Vision..."
for i in $(seq 1 30); do
  if curl -fsS --max-time 3 http://127.0.0.1:3100/healthz >/dev/null 2>&1 && curl -fsS --max-time 3 http://127.0.0.1:8090/healthz >/dev/null 2>&1; then break; fi
  sleep 2
done

cat <<EOF

=====================================================================
AUTERRA CORE SERVER READY (inference DISABLED)
Portal (server-side): http://127.0.0.1:3100
Brain: 127.0.0.1:8090   Keycloak: 127.0.0.1:8080   Vision: 127.0.0.1:8110
QA CEO login: qa.ceo / password in /etc/auterra/local-test-user.json (and secrets/local-test-user.json)
SSH key: bundle secrets/auterra_server_ed25519 (private) + .pubkey was added to /root/.ssh/authorized_keys
From your laptop (Tailscale or LAN IP of THIS server):
  ssh -i auterra_server_ed25519 -L 3100:127.0.0.1:3100 -L 8080:127.0.0.1:8080 -L 5678:127.0.0.1:5678 root@<server-tailscale-or-lan-ip>
Then open http://127.0.0.1:3100 on your laptop.
Optional n8n Queue Mode: sudo bash $BUNDLE_DIR/install-n8n.sh
Start/stop: sudo bash $APP_DIR/scripts/linux/start.sh | stop.sh | status.sh
=====================================================================
EOF
