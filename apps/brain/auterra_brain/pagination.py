"""Bounded keyset pagination with opaque cursors.

Cursors encode the last row's sort key only; they never carry tenant, actor or
ACL state, so a forged cursor can at most skip rows the caller may already see.
"""
from __future__ import annotations

import base64
import json

from .errors import ValidationFailure

DEFAULT_LIMIT = 50
MAX_LIMIT = 100


def clamp_limit(limit: int | None) -> int:
    if limit is None:
        return DEFAULT_LIMIT
    try:
        value = int(limit)
    except (TypeError, ValueError):
        raise ValidationFailure("limit must be an integer")
    if value < 1:
        raise ValidationFailure("limit must be >= 1")
    return min(value, MAX_LIMIT)


def encode_cursor(*key) -> str:
    raw = json.dumps(list(key), separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def decode_cursor(cursor: str | None, arity: int, types: tuple[type, ...]) -> tuple | None:
    if not cursor:
        return None
    if len(cursor) > 512:
        raise ValidationFailure("cursor is invalid")
    try:
        padded = cursor + "=" * (-len(cursor) % 4)
        value = json.loads(base64.urlsafe_b64decode(padded.encode("ascii")).decode("utf-8"))
    except Exception:
        raise ValidationFailure("cursor is invalid")
    if not isinstance(value, list) or len(value) != arity or not all(isinstance(v, t) and not isinstance(v, bool) for v, t in zip(value, types)):
        raise ValidationFailure("cursor is invalid")
    return tuple(value)


def page(rows: list, limit: int, key) -> dict:
    """`rows` must be fetched with LIMIT limit+1; returns items and next cursor."""
    has_more = len(rows) > limit
    items = rows[:limit]
    return {"items": items, "next_cursor": encode_cursor(*key(items[-1])) if has_more and items else None}
