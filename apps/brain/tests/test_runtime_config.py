from __future__ import annotations

from auterra_brain.__main__ import runtime_from_env
from auterra_brain.inference import LocalInferenceClient, UnavailableInference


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
