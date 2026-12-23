"""Durable corporate chats: user messages are persisted before any model call."""
from __future__ import annotations

from datetime import datetime
import json
from typing import Callable

from .db import Database
from .errors import Conflict, Forbidden, NotFound, ValidationFailure
from .inference import InferenceProvider
from .pagination import MAX_LIMIT, clamp_limit, decode_cursor, page
from .registry import AgentRegistry
from .runs import RunService
from .security import AuthContext
from .util import canonical_json, new_id, now_utc, to_iso

MAX_MESSAGE = 50_000
ACTIVE_RUN_STATES = ("QUEUED", "RUNNING", "WAITING_APPROVAL")


def _conversation(row) -> dict:
    result = dict(row)
    # Stored lifecycle is OPEN|ARCHIVED; PAUSED is OPEN with paused_at set (additive column, no CHECK rebuild).
    if result["state"] == "OPEN" and result.get("paused_at"):
        result["state"] = "PAUSED"
    return result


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
        return self.page_conversations(ctx, limit=MAX_LIMIT)["items"]

    def page_conversations(self, ctx: AuthContext, *, limit: int | None = None, cursor: str | None = None, agent_id: str | None = None) -> dict:
        ctx.require("brain.chat.read")
        size = clamp_limit(limit)
        after = decode_cursor(cursor, 2, (str, str))
        sql = "SELECT * FROM conversations WHERE tenant_id=? AND (owner_id=? OR ?=true)"
        params: list = [ctx.principal.tenant_id, ctx.principal.id, ctx.principal.has("brain.admin")]
        if agent_id:
            sql += " AND agent_id=?"
            params.append(agent_id)
        if after:
            sql += " AND (updated_at<? OR (updated_at=? AND id<?))"
            params += [after[0], after[0], after[1]]
        with self.db.read() as conn:
            rows = conn.execute(sql + " ORDER BY updated_at DESC, id DESC LIMIT ?", (*params, size + 1)).fetchall()
        return page([_conversation(r) for r in rows], size, lambda c: (c["updated_at"], c["id"]))

    def list_messages(self, ctx: AuthContext, conversation_id: str) -> list[dict]:
        self.get_conversation(ctx, conversation_id)
        with self.db.read() as conn:
            rows = conn.execute("SELECT * FROM conversation_messages WHERE conversation_id=? ORDER BY seq", (conversation_id,)).fetchall()
        return [_message(r) for r in rows]

    def page_messages(self, ctx: AuthContext, conversation_id: str, *, limit: int | None = None, cursor: str | None = None) -> dict:
        """Newest-first pages for upward infinite scroll; items inside a page are chronological."""
        self.get_conversation(ctx, conversation_id)
        size = clamp_limit(limit)
        before = decode_cursor(cursor, 1, (int,))
        sql = "SELECT * FROM conversation_messages WHERE conversation_id=?"
        params: list = [conversation_id]
        if before:
            sql += " AND seq<?"
            params.append(before[0])
        with self.db.read() as conn:
            rows = conn.execute(sql + " ORDER BY seq DESC LIMIT ?", (*params, size + 1)).fetchall()
        result = page([_message(r) for r in rows], size, lambda m: (m["seq"],))
        result["items"].reverse()
        return result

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
        if conversation["state"] == "PAUSED":
            raise Conflict("Conversation is paused; resume it to continue")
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

    def set_paused(self, ctx: AuthContext, conversation_id: str, paused: bool) -> dict:
        """OPEN -> PAUSED and PAUSED -> OPEN only; ARCHIVED is terminal."""
        ctx.require("brain.chat.write")
        current = self.get_conversation(ctx, conversation_id)
        if current["state"] != ("OPEN" if paused else "PAUSED"):
            raise Conflict("Conversation cannot be paused" if paused else "Conversation is not paused")
        now = to_iso(self.clock())
        guard = "paused_at IS NULL" if paused else "paused_at IS NOT NULL"
        with self.db.tx() as conn:
            changed = conn.execute(f"UPDATE conversations SET paused_at=?, version=version+1, updated_at=? WHERE id=? AND state='OPEN' AND {guard}",
                                   (now if paused else None, now, conversation_id)).rowcount
            if changed != 1:
                raise Conflict("Conversation changed concurrently")
            return _conversation(conn.execute("SELECT * FROM conversations WHERE id=?", (conversation_id,)).fetchone())

    def mark_read(self, ctx: AuthContext, conversation_id: str, seq: int) -> dict:
        ctx.require("brain.chat.read")
        conversation = self.get_conversation(ctx, conversation_id)
        if conversation["owner_id"] != ctx.principal.id:
            return conversation  # admins may read others' chats without touching the owner's unread counter
        with self.db.tx() as conn:
            top = conn.execute("SELECT COALESCE(MAX(seq),0) FROM conversation_messages WHERE conversation_id=?", (conversation_id,)).fetchone()[0]
            # Monotonic and capped at the real last message: no version bump, ordering is untouched.
            conn.execute("UPDATE conversations SET last_read_seq=? WHERE id=? AND last_read_seq<?", (min(max(seq, 0), top), conversation_id, min(max(seq, 0), top)))
            return _conversation(conn.execute("SELECT * FROM conversations WHERE id=?", (conversation_id,)).fetchone())

    def roster(self, ctx: AuthContext) -> list[dict]:
        """Agents as employee chats for the caller: latest chat, last message, live status, unread count.

        Four aggregate queries regardless of history size (agents are a bounded registry).
        """
        ctx.require("brain.chat.read")
        tenant, owner = ctx.principal.tenant_id, ctx.principal.id
        agents = [a for a in self.agents.list() if all(ctx.principal.has(s) for s in a.required_scopes)]
        with self.db.read() as conn:
            latest: dict[str, dict] = {}
            for row in conn.execute("SELECT * FROM conversations c WHERE tenant_id=? AND owner_id=? AND updated_at=(SELECT MAX(updated_at) FROM conversations c2 WHERE c2.tenant_id=c.tenant_id AND c2.owner_id=c.owner_id AND c2.agent_id=c.agent_id) ORDER BY id DESC", (tenant, owner)).fetchall():
                latest.setdefault(row["agent_id"], _conversation(row))
            unread = {r[0]: r[1] for r in conn.execute(
                "SELECT c.agent_id, COUNT(*) FROM conversation_messages m JOIN conversations c ON c.id=m.conversation_id "
                "WHERE c.tenant_id=? AND c.owner_id=? AND m.sender_type='AGENT' AND m.seq>c.last_read_seq GROUP BY c.agent_id", (tenant, owner)).fetchall()}
            active = {r[0]: r[1] for r in conn.execute(
                f"SELECT agent_id, COUNT(*) FROM runs WHERE tenant_id=? AND owner_id=? AND state IN ({','.join('?' * len(ACTIVE_RUN_STATES))}) GROUP BY agent_id",
                (tenant, owner, *ACTIVE_RUN_STATES)).fetchall()}
            ids = [c["id"] for c in latest.values()]
            last: dict[str, dict] = {}
            if ids:
                marks = ",".join("?" * len(ids))
                for row in conn.execute(f"SELECT m.* FROM conversation_messages m WHERE m.conversation_id IN ({marks}) AND m.seq=(SELECT MAX(seq) FROM conversation_messages x WHERE x.conversation_id=m.conversation_id)", ids).fetchall():
                    last[row["conversation_id"]] = _message(row)
        items = []
        for a in agents:
            conv = latest.get(a.id)
            msg = last.get(conv["id"]) if conv else None
            status = "ACTIVE" if active.get(a.id) else {"PAUSED": "PAUSED", "ARCHIVED": "STOPPED"}.get(conv["state"] if conv else "", "IDLE")
            items.append({
                "agent_id": a.id, "persona": a.persona or a.title, "position": a.position or a.title, "department": a.department, "status": status,
                "unread": int(unread.get(a.id, 0)), "active_runs": int(active.get(a.id, 0)),
                "conversation": {"id": conv["id"], "title": conv["title"], "state": conv["state"]} if conv else None,
                "last_message": {"sender_type": msg["sender_type"], "preview": msg["content"][:160], "created_at": msg["created_at"]} if msg else None,
                "last_activity_at": (msg["created_at"] if msg else conv["updated_at"]) if conv else None,
            })
        items.sort(key=lambda i: i["persona"])
        items.sort(key=lambda i: i["last_activity_at"] or "", reverse=True)
        return items
