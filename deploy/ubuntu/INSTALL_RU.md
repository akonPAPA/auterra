# AUTERRA — установка на Ubuntu 26 LTS (bundle)

**Внимание:** в архиве лежат приватный SSH-ключ и все пароли/секреты приложения. Не публикуйте архив, не коммитьте его в git, не пересылайте в открытые чаты. После установки сохраните архив в защищённом месте или удалите.

## Что внутри

- `install.sh` — основной установщик: PostgreSQL, Keycloak 26.4.0 (native), Python venv, Brain, Corporate Portal, Vision Gateway, systemd units, SSH public key для root, QA-пользователь `qa.ceo`.
- `install-n8n.sh` — **опционально**: нативный n8n Queue Mode (main + worker concurrency=5 + Valkey + PostgreSQL) через Docker Compose.
- `n8n-compose.yml` — compose-файл для n8n.
- `start.sh`, `stop.sh`, `status.sh` — управление systemd-сервисами AUTERRA на сервере.
- `create_test_user.py` — создаёт/обновляет локального QA CEO `qa.ceo` в Keycloak.
- `setup_n8n_owner.py` — настраивает n8n owner для единого входа из Portal.
- `secrets/app.env` — сгенерированные пароли/секреты (БД, Keycloak admin, OIDC client secret, Vision token, n8n secret, QA CEO).
- `secrets/auterra_server_ed25519` — приватный SSH-ключ (без passphrase, для входа root).
- `secrets/auterra_server_ed25519.pubkey` — публичный SSH-ключ; `install.sh` добавит его в `/root/.ssh/authorized_keys`.
- `secrets/local-test-user.json` — копия данных входа `qa.ceo` (пароль также попадёт в `/etc/auterra/local-test-user.json`).

## Требования к серверу

- Ubuntu 26 LTS, root-доступ.
- Исходящий интернет (apt, GitHub, Keycloak download, Docker images — для n8n).
- Желательно 6+ GB RAM; n8n+Postgres+Keycloak потребляют заметно больше, чем один Portal.
- Домен **не обязателен** для первого запуска: работаем через SSH-туннель.

## 1. Скопировать архив на сервер

Скопируй `auterra-server-bundle.zip` на сервер любым доступным способом (панель хостинга, веб-консоль, `scp`). Затем по SSH/консоли root:

```bash
mkdir -p /root/auterra-bundle
cd /root/auterra-bundle
unzip /root/auterra-server-bundle.zip -d .
ls -la
```

Если `unzip` ещё не установлен: `apt update && apt install -y unzip`.

## 2. Запустить основной установщик

```bash
cd /root/auterra-bundle
chmod +x *.sh
sudo bash install.sh
```

Установщик:

1. ставит пакеты (`python3`, `venv`, `postgresql`, `openssh-server`, Java и др.);
2. клонирует ветку `release/local-preflight` в `/opt/auterra`;
3. создаёт системного пользователя `auterra`, каталоги `/var/lib/auterra`;
4. создаёт роль/БД `auterra_brain` в PostgreSQL;
5. устанавливает Python-зависимости Brain, Portal, Vision;
6. скачивает Keycloak 26.4.0, делает realm `auterra-corporate` из шаблона, подставляет сгенерированный client secret;
7. пишет env-файлы в `/etc/auterra/*.env` и systemd units `auterra-keycloak`, `auterra-brain`, `auterra-portal`, `auterra-vision`;
8. добавляет публичный SSH-ключ в `/root/.ssh/authorized_keys`;
9. запускает сервисы и создаёт пользователя `qa.ceo`.

**Inference при этом выключен** (`AUTERRA_BRAIN_INFERENCE_ENABLED=false` в `/etc/auterra/brain.env`).

### Проверка на сервере

```bash
bash /opt/auterra/scripts/linux/status.sh
systemctl status auterra-brain auterra-portal auterra-vision auterra-keycloak --no-pager
curl -fsS http://127.0.0.1:3100/healthz
```

## 3. SSH-подключение с ноутбука

Приватный ключ лежит в архиве: `secrets/auterra_server_ed25519`. Сохрани его на ноутбуке, например в `C:\Users\<имя>\.ssh\auterra_server_ed25519`.

PowerShell (Windows) — ограничить права и подключиться по Tailscale/LAN IP сервера:

```powershell
icacls "$env:USERPROFILE\.ssh\auterra_server_ed25519" /inheritance:r /grant:r "$env:USERNAME:R"
ssh -i "$env:USERPROFILE\.ssh\auterra_server_ed25519" root@<IP-СЕРВЕРА>
```

Для доступа **из любой точки** сначала установи Tailscale на сервере и ноутбуке (см. раздел 7), используй его адрес `100.x.x.x`.

Проверка, что ключ добавлен:

```bash
cat /root/.ssh/authorized_keys
```

Если хочешь отключить вход root по паролю и оставить только ключ — убедись, что вход по ключу уже работает, затем в `/etc/ssh/sshd_config`:

```
PermitRootLogin prohibit-password
PasswordAuthentication no
```

и `systemctl reload ssh`.

## 4. Открыть Portal с ноутбука через SSH-туннель

На ноутбуке:

```powershell
ssh -i "$env:USERPROFILE\.ssh\auterra_server_ed25519" -L 3100:127.0.0.1:3100 -L 8080:127.0.0.1:8080 -L 5678:127.0.0.1:5678 root@<IP-СЕРВЕРА>
```

Оставь окно SSH открытым и открой в браузере ноутбука:

**http://127.0.0.1:3100**

Логин: `qa.ceo`. Пароль — в `secrets/local-test-user.json` (на сервере также `/etc/auterra/local-test-user.json`).

Порты туннеля:
- `3100` — Portal;
- `8080` — Keycloak (без него не сработает вход);
- `5678` — нативный n8n UI (если установлен n8n).

## 5. Установить n8n (опционально)

Нужен Docker. Скрипт попробует поставить `docker.io` и compose-плагин, затем поднимет 4 контейнера: PostgreSQL 18.4, Valkey 8.1.0, n8n main 2.50.16, n8n worker `--concurrency=5`. Порты публикуются только на `127.0.0.1`: n8n UI `5678`, БД монитора `55433`.

```bash
cd /root/auterra-bundle
sudo bash install-n8n.sh
```

После этого Portal сам выполнит серверный вход в n8n и откроет нативный UI внутри раздела **n8n** — отдельный логин n8n не нужен. Аккаунт n8n owner и его пароль сгенерированы в `secrets/app.env` (`N8N_OWNER_PASSWORD`) и сохраняются в `/etc/auterra/n8n-owner.json`.

Проверка:

```bash
docker compose -f /opt/auterra/scripts/linux/n8n-compose.yml --env-file /etc/auterra/n8n.env ps
curl -fsS http://127.0.0.1:5678/rest/settings | head -c 200
```

Если n8n-контейнеры не стартуют: `docker compose -f /opt/auterra/scripts/linux/n8n-compose.yml --env-file /etc/auterra/n8n.env logs --tail=100 n8n-main`.

## 6. Включение inference на сервере (позже, после развёртывания модели)

Сначала подними локальный OpenAI-совместимый endpoint на сервере (Ollama/vLLM/llama.cpp и т.п.), например на `127.0.0.1:11434/v1`. Наружу его не открывай.

Затем отредактируй `/etc/auterra/brain.env`:

```
AUTERRA_BRAIN_INFERENCE_ENABLED=true
AUTERRA_BRAIN_LOCAL_INFERENCE_URL=http://127.0.0.1:11434/v1
AUTERRA_BRAIN_LOCAL_INFERENCE_MODEL=<имя модели>
AUTERRA_BRAIN_LOCAL_INFERENCE_TIMEOUT=180
```

и перезапусти Brain:

```bash
systemctl restart auterra-brain
```

Проверка статуса — в Portal `/settings` (AI Gateway должен стать включённым) или через API `/v1/inference/status`. Модель/веса в архив не входят и скриптом не скачиваются.

## 7. Доступ из любой точки — Tailscale (рекомендуется)

На сервере:

```bash
curl -fsSL https://tailscale.com/install.sh | sh
tailscale up
tailscale ip -4
```

На ноутбуке/телефоне установи Tailscale и войди в тот же аккаунт. Подключайся по адресу `100.x.x.x`:

```powershell
ssh -i "$env:USERPROFILE\.ssh\auterra_server_ed25519" -L 3100:127.0.0.1:3100 -L 8080:127.0.0.1:8080 -L 5678:127.0.0.1:5678 root@100.x.x.x
```

## 8. Домен и публичный вход (когда подключишь домен)

Сейчас OIDC issuer/redirect рассчитаны на loopback-туннель: `http://127.0.0.1:8080/...`, `http://127.0.0.1:3100/auth/callback`. Для публичного HTTPS-домена нужно:

- Cloudflare DNS + Tunnel + Access (или nginx с TLS) на `portal.домен` и `auth.домен`;
- обновить `/etc/auterra/portal.env` и `/etc/auterra/brain.env` (issuer/audience/redirect на публичные URL);
- обновить redirect URIs/web origins клиента в Keycloak realm `auterra-corporate`;
- `AUTERRA_PORTAL_COOKIE_SECURE=true`;
- перезапустить сервисы.

Без этого не открывай Portal/Keycloak напрямую в интернет.

## 9. Управление

```bash
# статус
bash /opt/auterra/scripts/linux/status.sh
# остановить приложения (PostgreSQL остаётся)
sudo bash /opt/auterra/scripts/linux/stop.sh
# остановить всё, включая PostgreSQL
sudo bash /opt/auterra/scripts/linux/stop.sh --all
# запустить
sudo bash /opt/auterra/scripts/linux/start.sh
# логи
journalctl -u auterra-brain -u auterra-portal -u auterra-vision -u auterra-keycloak -n 100 --no-pager
```

## 10. Важные оговорки

- Скрипты подготовлены под Ubuntu, но проверены только синтаксически/по частям на Windows-машине: **первый запуск на твоём сервере нужно контролировать по выводу**. Возможны отличия имён пакетов Ubuntu 26 (например, Java/Keycloak) и версии Docker Compose.
- Основной установщик не скачивает модель и не запускает inference.
- n8n-контейнеры с Docker Compose не тестировались runtime в этом окружении (Docker отсутствовал); первый запуск смотри в `docker compose logs`.
- Все секреты в `secrets/app.env` — сгенерированы случайно; при компрометации архива смени их и перегенерируй SSH-ключ.
- После установки скрипты также лежат в `/opt/auterra/scripts/linux/`.
