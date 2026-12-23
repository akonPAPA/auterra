from __future__ import annotations

import pytest

from auterra_brain.__main__ import context_from_config, runtime_from_env
from auterra_brain.inference import LocalInferenceClient, UnavailableInference


def test_static_principal_keeps_roles_for_role_dashboards():
    ctx = context_from_config({"id": "u1", "tenant_id": "t1", "roles": ["SALES", "TRUSTED_ADMIN", "SALES"]})
    assert ctx.principal.roles == ("SALES", "TRUSTED_ADMIN")
    assert context_from_config({"id": "svc", "scopes": ["brain.tasks.read"]}).principal.roles == ()
    with pytest.raises(RuntimeError):
        context_from_config({"id": "u2", "roles": ["SUPERUSER"]})


def test_inference_flag_defaults_false_even_when_url_model_present(monkeypatch, tmp_path):
    monkeypatch.delenv("AUTERRA_BRAIN_OIDC_ISSUER", raising=False)
    monkeypatch.delenv("AUTERRA_BRAIN_OIDC_AUDIENCE", raising=False)
    monkeypatch.setenv("AUTERRA_BRAIN_DB", str(tmp_path / "brain.sqlite3"))
    monkeypatch.setenv("AUTERRA_BRAIN_AUTH_TOKENS", "{}")
    monkeypatch.setenv("AUTERRA_BRAIN_LOCAL_INFERENCE_URL", "http://127.0.0.1:11434/v1")
    monkeypatch.setenv("AUTERRA_BRAIN_LOCAL_INFERENCE_MODEL", "future-local-model")
    monkeypatch.delenv("AUTERRA_BRAIN_INFERENCE_ENABLED", raising=False)
    rt = runtime_from_env()
    assert isinstance(rt.inference, UnavailableInference)
    monkeypatch.setenv("AUTERRA_BRAIN_INFERENCE_ENABLED", "true")
    rt2 = runtime_from_env()
    assert isinstance(rt2.inference, LocalInferenceClient)
    rt2.inference.close()
