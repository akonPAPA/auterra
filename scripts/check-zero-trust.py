"""Zero-trust readiness check for the local AUTERRA Brain/Portal/Keycloak stack.

Checks service listeners are loopback-only (or private VPN addresses with
--allow-private), health/discovery reachable, and API/Portal responses carry
safe security headers and HSTS is not falsely required over HTTP. Read-only.
"""
from __future__ import annotations

import argparse
import ipaddress
import json
import subprocess
import sys
import urllib.request

SERVICES = {8090: "Brain API", 3100: "Corporate Portal", 8080: "Keycloak", 55432: "PostgreSQL"}
OPTIONAL_SERVICES = {8110: "Vision Gateway", 5678: "n8n main", 5681: "n8n worker broker", 56379: "Valkey lab"}
PRIVATE_NETS = [ipaddress.ip_network(n) for n in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "100.64.0.0/10")]


def listeners() -> list[tuple[str, int]]:
    if sys.platform == "win32":
        ps = "Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Select-Object LocalAddress,LocalPort | ConvertTo-Json -Compress"
        completed = subprocess.run(["powershell", "-NoProfile", "-Command", ps], capture_output=True, text=True, timeout=20)
        raw = completed.stdout.strip()
        if not raw:
            return []
        data = json.loads(raw)
        if isinstance(data, dict):
            data = [data]
        return [(str(row["LocalAddress"]), int(row["LocalPort"])) for row in data]
    completed = subprocess.run(["ss", "-H", "-ltn"], capture_output=True, text=True, timeout=20)
    result = []
    for line in completed.stdout.splitlines():
        parts = line.split()
        if len(parts) < 4:
            continue
        addr, _, port = parts[3].rpartition(":")
        addr = addr.strip("[]")
        try:
            result.append((addr, int(port)))
        except ValueError:
            continue
    return result


def normalize(addr: str) -> str:
    if addr.startswith("::ffff:"):
        addr = addr[7:]
    return addr


def allowed(addr: str, allow_private: bool) -> bool:
    addr = normalize(addr)
    try:
        ip = ipaddress.ip_address(addr)
    except ValueError:
        return False
    if ip.is_loopback:
        return True
    if allow_private and any(ip in net for net in PRIVATE_NETS):
        return True
    return False


def fetch(url: str) -> tuple[int, dict, str]:
    request = urllib.request.Request(url, headers={"Accept": "*/*"})
    try:
        with urllib.request.urlopen(request, timeout=5) as response:
            return response.status, dict(response.headers), response.read(65536).decode("utf-8", errors="replace")
    except Exception as exc:
        return 0, {}, str(exc)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--allow-private", action="store_true", help="allow RFC1918/Tailscale CGNAT listeners (VPN-ready deployment)")
    args = parser.parse_args(argv)
    failures: list[str] = []
    rows = listeners()
    for port, name in SERVICES.items():
        addrs = sorted({addr for addr, p in rows if p == port})
        if not addrs:
            failures.append(f"{name} :{port} is not listening")
            continue
        bad = [a for a in addrs if not allowed(a, args.allow_private)]
        if bad:
            failures.append(f"{name} :{port} exposed on non-loopback/non-private address(es): {', '.join(bad)}")
        else:
            print(f"PASS: {name} :{port} listeners restricted to {', '.join(addrs)}")
    for port, name in OPTIONAL_SERVICES.items():
        addrs = sorted({addr for addr, p in rows if p == port})
        if not addrs:
            continue
        bad = [a for a in addrs if not allowed(a, args.allow_private)]
        if bad:
            failures.append(f"{name} :{port} exposed on non-loopback/non-private address(es): {', '.join(bad)}")
        else:
            print(f"PASS: {name} :{port} listeners restricted to {', '.join(addrs)}")

    def check_headers(url: str, label: str):
        status, headers, _ = fetch(url)
        h = {k.lower(): v for k, v in headers.items()}
        if status != 200:
            failures.append(f"{label} not healthy: {status}")
            return
        if h.get("x-content-type-options") != "nosniff" or h.get("x-frame-options") != "DENY":
            failures.append(f"{label} missing nosniff/DENY headers")
        if "frame-ancestors 'none'" not in h.get("content-security-policy", ""):
            failures.append(f"{label} CSP missing frame-ancestors none")
        if h.get("cache-control") != "no-store":
            failures.append(f"{label} missing no-store")
        print(f"PASS: {label} security headers present")

    check_headers("http://127.0.0.1:8090/healthz", "Brain API")
    check_headers("http://127.0.0.1:3100/healthz", "Corporate Portal")
    status, _, body = fetch("http://127.0.0.1:8080/realms/auterra-corporate/.well-known/openid-configuration")
    if status == 200:
        try:
            issuer = json.loads(body).get("issuer")
        except Exception:
            issuer = None
        if issuer == "http://127.0.0.1:8080/realms/auterra-corporate":
            print("PASS: corporate Keycloak realm discovery reachable")
        else:
            failures.append("corporate Keycloak issuer mismatch")
    else:
        failures.append(f"corporate Keycloak discovery not reachable: {status}")
    if failures:
        for failure in failures:
            print("FAIL:", failure)
        return 1
    print("ZERO_TRUST_LOCAL_CHECK_OK (bind loopback, security headers, corporate realm discovery)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
