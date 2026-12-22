"""Fail-closed inference boundary. No provider means no fabricated answer."""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Protocol, runtime_checkable

from .errors import InferenceUnavailable


@dataclass(frozen=True)
class InferenceRequest:
    run_id: str
    agent_id: str
    principal_id: str
    prompt: str
    context: tuple[dict, ...] = field(default_factory=tuple)


@dataclass(frozen=True)
class InferenceResponse:
    text: str
    model: str = ""
    citations: tuple[dict, ...] = field(default_factory=tuple)


@runtime_checkable
class InferenceProvider(Protocol):
    def complete(self, request: InferenceRequest) -> InferenceResponse: ...


class UnavailableInference:
    """Default provider: inference is not configured in this environment."""

    def complete(self, request: InferenceRequest) -> InferenceResponse:
        raise InferenceUnavailable("Inference runtime is not configured")
