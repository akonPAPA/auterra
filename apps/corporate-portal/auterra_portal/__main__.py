"""Local Corporate Portal entrypoint (configure via environment, no baked secrets)."""
from __future__ import annotations

import os
from pathlib import Path

import uvicorn

from .app import PortalConfig, create_portal
from .brain import BrainClient
from .n8n import N8nLauncher
from .store import PortalStore
from .vision import VisionClient


def main() -> None:
    required = ["AUTERRA_PORTAL_OIDC_ISSUER", "AUTERRA_PORTAL_CLIENT_ID", "AUTERRA_PORTAL_CLIENT_SECRET", "AUTERRA_PORTAL_REDIRECT_URI"]
    missing = [k for k in required if not os.environ.get(k)]
    if missing:
        raise RuntimeError("Missing portal configuration: " + ", ".join(missing))
    config = PortalConfig(
        issuer=os.environ["AUTERRA_PORTAL_OIDC_ISSUER"], client_id=os.environ["AUTERRA_PORTAL_CLIENT_ID"],
        client_secret=os.environ["AUTERRA_PORTAL_CLIENT_SECRET"], redirect_uri=os.environ["AUTERRA_PORTAL_REDIRECT_URI"],
        cookie_secure=os.environ.get("AUTERRA_PORTAL_COOKIE_SECURE", "true").lower() == "true",
        session_ttl_seconds=int(os.environ.get("AUTERRA_PORTAL_SESSION_TTL", "3600")),
        csrf_secret=os.environ.get("AUTERRA_PORTAL_CSRF_SECRET", ""),
        web_dist=os.environ.get("AUTERRA_PORTAL_WEB_DIST", str(Path(__file__).resolve().parents[2] / "corporate-web" / "dist")),
        n8n_origin=os.environ.get("AUTERRA_N8N_URL", "http://127.0.0.1:5678").rstrip("/"),
    )
    data_dir = Path(os.environ.get("AUTERRA_PORTAL_DATA_DIR", "data/portal"))
    vision = None
    if os.environ.get("AUTERRA_VISION_URL") and os.environ.get("AUTERRA_VISION_TOKEN"):
        vision = VisionClient(os.environ["AUTERRA_VISION_URL"], os.environ["AUTERRA_VISION_TOKEN"])
    owner_file = Path(os.environ.get("AUTERRA_N8N_OWNER_FILE", str(Path(__file__).resolve().parents[3] / "data" / "n8n-owner.json")))
    # Portal proxies n8n same-origin at /studio/*; n8n's REST assets still live at origin root.
    n8n_launcher = N8nLauncher(base_url=config.n8n_origin, credentials_file=owner_file) if owner_file.is_file() else None
    app = create_portal(
        config,
        store=PortalStore(data_dir / "portal.sqlite3"),
        brain=BrainClient(os.environ.get("AUTERRA_BRAIN_URL", "http://127.0.0.1:8090"), timeout=float(os.environ.get("AUTERRA_BRAIN_HTTP_TIMEOUT", "60"))),
        vision=vision,
        n8n_launcher=n8n_launcher,
    )
    uvicorn.run(app, host=os.environ.get("AUTERRA_PORTAL_HOST", "127.0.0.1"), port=int(os.environ.get("AUTERRA_PORTAL_PORT", "3100")))


if __name__ == "__main__":
    main()
