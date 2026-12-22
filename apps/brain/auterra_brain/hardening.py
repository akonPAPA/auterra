"""Abuse/rate limiting and safe response header helpers."""
from __future__ import annotations

from collections import deque
import hashlib
import threading
import time


class RateLimiter:
    """In-process sliding-window limiter (per worker). Put a shared edge limiter in front for multi-worker."""

    def __init__(self, limit: int, window_seconds: float = 60.0, *, clock=time.monotonic, max_keys: int = 20000):
        self.limit = max(1, int(limit))
        self.window = float(window_seconds)
        self._clock = clock
        self._max_keys = max_keys
        self._hit: dict[str, deque] = {}
        self._lock = threading.Lock()

    def allow(self, key: str) -> tuple[bool, int]:
        now = self._clock()
        with self._lock:
            if len(self._hit) > self._max_keys:
                # Drop buckets whose last hit is outside the window to bound memory.
                stale = [k for k, q in self._hit.items() if not q or now - q[-1] > self.window]
                for k in stale:
                    del self._hit[k]
            q = self._hit.get(key)
            if q is None:
                q = deque()
                self._hit[key] = q
            while q and now - q[0] >= self.window:
                q.popleft()
            if len(q) >= self.limit:
                retry = max(1, int(self.window - (now - q[0])) + 1)
                return False, retry
            q.append(now)
            return True, 0


def client_key(headers_authorization: str | None, client_host: str | None) -> str:
    if headers_authorization and headers_authorization.lower().startswith("bearer "):
        token = headers_authorization[7:].strip()
        if token:
            return "token:" + hashlib.sha256(token.encode()).hexdigest()[:24]
    return "ip:" + (client_host or "unknown")


def security_headers(*, https: bool = False, csp: str | None = None) -> dict[str, str]:
    headers = {
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
        "Referrer-Policy": "no-referrer",
        "Cache-Control": "no-store",
        "Pragma": "no-cache",
        "Permissions-Policy": "geolocation=(), camera=(), microphone=(), payment=()",
        "Content-Security-Policy": csp or "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
        "Cross-Origin-Resource-Policy": "same-origin",
    }
    if https:
        headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
    return headers
