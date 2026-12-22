from __future__ import annotations

from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[3]
INFRA = ROOT / "infra" / "brain"


def test_systemd_units_are_hardened_and_use_env_files():
    for name in ("auterra-brain.service", "auterra-portal.service", "auterra-backup.service"):
        text = (INFRA / "systemd" / name).read_text(encoding="utf-8")
        for directive in ("ProtectSystem=strict", "NoNewPrivileges=true", "PrivateTmp=true", "ProtectHome=true", "UMask=0077", "User=auterra", "CapabilityBoundingSet=", "ReadWritePaths="):
            assert directive in text, f"{name} missing {directive}"
        assert "0.0.0.0" not in text
        assert "CHANGE_ME" not in text and "password" not in text.lower()
    brain = (INFRA / "systemd" / "auterra-brain.service").read_text(encoding="utf-8")
    assert "EnvironmentFile=/etc/auterra/brain.env" in brain and "-m auterra_brain" in brain and "Restart=on-failure" in brain
    portal = (INFRA / "systemd" / "auterra-portal.service").read_text(encoding="utf-8")
    assert "EnvironmentFile=/etc/auterra/portal.env" in portal and "-m auterra_portal" in portal
    backup = (INFRA / "systemd" / "auterra-backup.service").read_text(encoding="utf-8")
    assert "AUTERRA_BRAIN_BACKUP_SOURCE_URL" in backup and "--keep 7" in backup and "auterra_brain.backup" in backup
    timer = (INFRA / "systemd" / "auterra-backup.timer").read_text(encoding="utf-8")
    assert "OnCalendar=" in timer and "Persistent=true" in timer


def test_cloudflared_ingress_is_outbound_only_to_loopback_and_has_catchall():
    text = (INFRA / "cloudflared" / "config.yml").read_text(encoding="utf-8")
    assert "0.0.0.0" not in text
    services = re.findall(r"service:\s*(\S+)", text)
    assert services == ["http://127.0.0.1:3100", "http://127.0.0.1:8090", "http://127.0.0.1:8080", "http_status:404"]
    assert "credentials-file:" in text and "TUNNEL_UUID" in text
    # Never include a credentials JSON or token in the repository.
    assert not list((INFRA / "cloudflared").glob("*.json"))


def test_env_examples_have_only_placeholders_and_no_secret_values():
    for name in ("env.example", "env.portal.example"):
        text = (INFRA / name).read_text(encoding="utf-8")
        assert "CHANGE_ME" in text
        assert "keycloakAdminPassword" not in text and "BEGIN PRIVATE KEY" not in text
        assert "AUTERRA_PORTAL_CLIENT_SECRET=CHANGE_ME" in text if name == "env.portal.example" else "postgresql://auterra:CHANGE_ME" in text
    brain = (INFRA / "env.example").read_text(encoding="utf-8")
    assert "AUTERRA_BRAIN_DOCUMENTS_DIR=/var/lib/auterra/brain/documents" in brain
    assert "AUTERRA_BRAIN_RATE_LIMIT_PER_MINUTE" in brain and "AUTERRA_BRAIN_MAX_BODY_BYTES" in brain
    portal = (INFRA / "env.portal.example").read_text(encoding="utf-8")
    assert "AUTERRA_PORTAL_DATA_DIR=/var/lib/auterra/portal" in portal and "AUTERRA_BRAIN_URL" in portal
    assert "AUTERRA_PORTAL_COOKIE_SECURE=true" in portal
    assert "AUTERRA_BRAIN_INFERENCE_ENABLED=false" in brain
    assert not any(line.startswith("AUTERRA_BRAIN_LOCAL_INFERENCE_URL=") for line in brain.splitlines())
    inference = (INFRA / "inference.env.example").read_text(encoding="utf-8")
    assert "AUTERRA_BRAIN_INFERENCE_ENABLED=false" in inference and "AUTERRA_EMBEDDINGS_ENABLED=false" in inference
    assert "AUTERRA_INFERENCE_MAC_MINI_URL=" in inference and "qwen4-35b-a3b" in inference


def test_zero_trust_runbook_covers_vpn_access_waf_and_restore():
    text = (INFRA / "README.md").read_text(encoding="utf-8")
    for phrase in ("Cloudflare Access", "Cloudflare Tunnel", "WireGuard/Tailscale", "No inbound", "WAF rate limiting", "restore drill", "check-zero-trust.py", "sslRequired=external", "ProtectSystem=strict"):
        assert phrase in text, f"runbook missing {phrase}"
    script = (ROOT / "scripts" / "check-zero-trust.py").read_text(encoding="utf-8")
    assert "--allow-private" in script and "frame-ancestors 'none'" in script and "55432" in script and "auterra-corporate" in script


def test_n8n_queue_compose_profile_is_pinned_and_loopback_bounded():
    text = (INFRA / "n8n-queue.compose.yml").read_text(encoding="utf-8")
    assert ":latest" not in text
    assert "docker.n8n.io/n8nio/n8n:2.50.16" in text and "valkey/valkey:8.1.0" in text and "postgres:18.4" in text
    assert "EXECUTIONS_MODE: queue" in text and "QUEUE_BULL_REDIS_HOST: n8n-redis" in text
    assert text.count('["worker", "--concurrency=5"]') == 2
    assert 'profiles: ["second-worker"]' in text and "N8N_CONCURRENCY_PRODUCTION_LIMIT" in text
    assert "127.0.0.1:5678:5678" in text and "0.0.0.0:5678" not in text
    assert "POSTGRES_DB: n8n" in text and "N8N_ENCRYPTION_KEY: ${N8N_ENCRYPTION_KEY:?set in local .env}" in text
    assert "POSTGRES_PASSWORD: ${N8N_DB_PASSWORD:?set in local .env}" in text and "DB_POSTGRESDB_PASSWORD: ${N8N_DB_PASSWORD:?set in local .env}" in text
    limits = [int(x) for x in re.findall(r"mem_limit:\s*(\d+)m", text)]
    # default profile = main + one worker + n8n postgres + redis = 4544 MiB; two-worker profile = 6336 MiB
    assert sum(limits[:4]) == 4544 and sum(limits[:4]) < 6144
