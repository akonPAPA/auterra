from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

from auterra_brain.api import BrainRuntime, build_runtime
from auterra_brain.security import AuthContext, Principal

T0 = datetime(2026, 12, 22, 9, 0, tzinfo=timezone.utc)


class MutableClock:
    def __init__(self) -> None:
        self.current = T0

    def __call__(self) -> datetime:
        return self.current

    def advance(self, **kwargs) -> datetime:
        self.current = self.current + timedelta(**kwargs)
        return self.current


OWNER_SCOPES = frozenset({
    "brain.run", "brain.execute", "brain.tools.invoke", "brain.admin",
    "memory.read", "memory.write", "memory.publish", "memory.review",
    "brain.approve", "brain.approve.high", "erp.reserve",
    "brain.chat.read", "brain.chat.write", "brain.tasks.read", "brain.tasks.write",
    "brain.tasks.assign", "brain.tasks.read_all", "brain.tasks.write_all",
    "brain.automation.read", "brain.automation.manage",
    "documents.read", "documents.write", "documents.review", "documents.publish",
    "analytics.read", "analytics.write",
    "audit.read",
    "crm.read", "crm.write",
})
BASE_SCOPES = frozenset({"brain.run", "brain.execute", "brain.tools.invoke", "memory.read"})
APPROVER_SCOPES = frozenset({"brain.approve", "brain.approve.high", "memory.read", "brain.run", "brain.tools.invoke"})


def make_tokens() -> dict[str, AuthContext]:
    owner = Principal("u1", "t1", ("sales",), OWNER_SCOPES, "confidential")
    sales2 = Principal("u4", "t1", ("sales",), frozenset({"memory.read"}), "internal")
    approver_a = Principal("u2", "t1", ("warehouse",), APPROVER_SCOPES, "internal")
    approver_b = Principal("u3", "t1", ("finance",), APPROVER_SCOPES, "confidential")
    other_tenant = Principal("u9", "t2", ("sales",), OWNER_SCOPES, "confidential")
    worker = Principal("u5", "t1", ("sales",), frozenset({"brain.tasks.read", "brain.tasks.write", "brain.chat.read"}), "internal")
    return {
        "tok-owner": AuthContext(owner),
        "tok-owner-stepup": AuthContext(owner, frozenset({"brain.tools.invoke", "brain.automation.manage"})),
        "tok-sales2": AuthContext(sales2),
        "tok-u2": AuthContext(approver_a),
        "tok-u3": AuthContext(approver_b),
        "tok-t2": AuthContext(other_tenant),
        "tok-worker": AuthContext(worker),
    }


@pytest.fixture
def clock() -> MutableClock:
    return MutableClock()


@pytest.fixture
def tokens() -> dict[str, AuthContext]:
    return make_tokens()


@pytest.fixture
def runtime(tmp_path: Path, clock: MutableClock, tokens: dict[str, AuthContext]) -> BrainRuntime:
    return build_runtime(tmp_path / "brain.sqlite3", tokens=tokens, clock=clock)


@pytest.fixture
def ctx(tokens: dict[str, AuthContext]) -> AuthContext:
    return tokens["tok-owner"]
