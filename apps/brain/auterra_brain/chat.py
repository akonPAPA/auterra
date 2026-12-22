"""Durable corporate chats: user messages are persisted before any model call."""
from __future__ import annotations

from datetime import datetime
import json
from typing import Callable

from .db import Database
from .errors import Conflict, Forbidden, NotFound, ValidationFailure
from .inference import InferenceProvider
from .registry import AgentRegistry
from .runs import RunService
from .security import AuthContext
from .util import canonical_json, new_id, now_utc, to_iso

MAX_MESSAGE = 50_000


def _conversation(row) -> dict:
    return dict(row)


def _message(row) -> dict:
    result = dict(row)
    result["citations"] = json.loads(result.pop("citations_json"))
    return result


class ChatService:
    def __init__(self, db: Database, runs: RunService, agents: AgentRegistry, *, clock: Callable[[], datetime] = now_utc):
        self.db = db
        self.runs = runs
        self.agents = agents
        self.clock = clock

    def create_conversation(self, ctx: AuthContext, agent_id: str, title: str) -> dict:
        ctx.require("brain.chat.write")
        agent = self.agents.get(agent_id)
        if agent is None:
            raise ValidationFailure("Unknown agent")
        for scope in agent.required_scopes:
            ctx.require(scope)
        if not title or not title.strip() or len(title) > 200:
            raise ValidationFailure("title must be 1..200 chars")
        now = self.clock()
        cid = new_id("conv")
        with self.db.tx() as conn:
            conn.execute("INSERT INTO conversations (id,tenant_id,owner_id,agent_id,title,state,version,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)",
                         (cid, ctx.principal.tenant_id, ctx.principal.id, agent_id, title.strip(), "OPEN", 1, to_iso(now), to_iso(now)))
            return _conversation(conn.execute("SELECT * FROM conversations WHERE id=?", (cid,)).fetchone())

    def get_conversation(self, ctx: AuthContext, conversation_id: str) -> dict:
        ctx.require("brain.chat.read")
        with self.db.read() as conn:
            row = conn.execute("SELECT * FROM conversations WHERE id=?", (conversation_id,)).fetchone()
        if row is None or row["tenant_id"] != ctx.principal.tenant_id:
            raise NotFound("Conversation not found")
        if row["owner_id"] != ctx.principal.id and not ctx.principal.has("brain.admin"):
            raise NotFound("Conversation not found")
        return _conversation(row)

    def list_conversations(self, ctx: AuthContext) -> list[dict]:
        ctx.require("brain.chat.read")
        with self.db.read() as conn:
            rows = conn.execute("SELECT * FROM conversations WHERE tenant_id=? AND (owner_id=? OR ?=true) ORDER BY updated_at DESC",
                                (ctx.principal.tenant_id, ctx.principal.id, ctx.principal.has("brain.admin"))).fetchall()
        return [_conversation(r) for r in rows]

    def list_messages(self, ctx: AuthContext, conversation_id: str) -> list[dict]:
        self.get_conversation(ctx, conversation_id)
        with self.db.read() as conn:
            rows = conn.execute("SELECT * FROM conversation_messages WHERE conversation_id=? ORDER BY seq", (conversation_id,)).fetchall()
        return [_message(r) for r in rows]

    def _append(self, conn, conversation: dict, sender_type: str, sender_id: str, content: str, *, citations=(), run_id=None, now: datetime) -> dict:
        seq = conn.execute("SELECT COALESCE(MAX(seq),0)+1 FROM conversation_messages WHERE conversation_id=?", (conversation["id"],)).fetchone()[0]
        mid = new_id("msg")
        conn.execute("INSERT INTO conversation_messages (id,conversation_id,tenant_id,seq,sender_type,sender_id,content,citations_json,run_id,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
                     (mid, conversation["id"], conversation["tenant_id"], seq, sender_type, sender_id, content, canonical_json(list(citations)), run_id, to_iso(now)))
        conn.execute("UPDATE conversations SET version=version+1, updated_at=? WHERE id=?", (to_iso(now), conversation["id"]))
        return _message(conn.execute("SELECT * FROM conversation_messages WHERE id=?", (mid,)).fetchone())

    def send_message(self, ctx: AuthContext, conversation_id: str, content: str, provider: InferenceProvider) -> dict:
        ctx.require("brain.chat.write")
        conversation = self.get_conversation(ctx, conversation_id)
        if conversation["state"] != "OPEN":
            raise Conflict("Conversation is archived")
        if not isinstance(content, str) or not content.strip() or len(content.encode("utf-8")) > MAX_MESSAGE:
            raise ValidationFailure("message content must be non-empty and within size limit")
        now = self.clock()
        with self.db.tx() as conn:
            # Persist the employee message durably before any external/model call.
            user_message = self._append(conn, conversation, "USER", ctx.principal.id, content, now=now)
        run = self.runs.create(ctx, conversation["agent_id"], {"query": content, "conversation_id": conversation_id})
        try:
            finished = self.runs.execute(ctx, run.id, provider)
        except Forbidden:
            # If the principal lacks brain.execute, the user message and queued run remain durable.
            finished = self.runs.get(ctx, run.id)
        assistant_message = None
        if finished.state == "SUCCEEDED" and finished.result:
            with self.db.tx() as conn:
                assistant_message = self._append(conn, conversation, "AGENT", conversation["agent_id"], finished.result["text"], citations=finished.result.get("citations", ()), run_id=run.id, now=self.clock())
        return {"conversation_id": conversation_id, "user_message": user_message, "run": finished, "assistant_message": assistant_message}

    def archive(self, ctx: AuthContext, conversation_id: str) -> dict:
        ctx.require("brain.chat.write")
        self.get_conversation(ctx, conversation_id)
        now = self.clock()
        with self.db.tx() as conn:
            conn.execute("UPDATE conversations SET state='ARCHIVED', version=version+1, updated_at=? WHERE id=? AND state='OPEN'", (to_iso(now), conversation_id))
            return _conversation(conn.execute("SELECT * FROM conversations WHERE id=?", (conversation_id,)).fetchone())
