"""Safe domain errors. Unknown exceptions are never serialized with stack traces."""
from __future__ import annotations


class BrainError(Exception):
    code = "BRAIN_ERROR"
    http_status = 400

    def __init__(self, message: str = "Request rejected", *, details: dict | None = None):
        super().__init__(message)
        self.safe_message = message
        self.details = details or {}

    def payload(self) -> dict:
        return {"code": self.code, "message": self.safe_message, "details": self.details}


class Unauthenticated(BrainError):
    code = "UNAUTHENTICATED"
    http_status = 401


class Forbidden(BrainError):
    code = "FORBIDDEN"
    http_status = 403


class NotFound(BrainError):
    code = "NOT_FOUND"
    http_status = 404


class Conflict(BrainError):
    code = "CONFLICT"
    http_status = 409


class ValidationFailure(BrainError):
    code = "VALIDATION_FAILED"
    http_status = 422


class Unavailable(BrainError):
    code = "UNAVAILABLE"
    http_status = 503


class InferenceUnavailable(BrainError):
    code = "INFERENCE_UNAVAILABLE"
    http_status = 503


class CitationError(BrainError):
    code = "UNVERIFIED_CITATION"
    http_status = 422


class InferenceProtocolError(BrainError):
    code = "INFERENCE_INVALID_RESPONSE"
    http_status = 502
