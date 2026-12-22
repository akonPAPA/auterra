"""Telegram webhook adapter: secret verification, chat/user allowlists, dedupe and durable chats."""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
import hmac
from typing import Callable

import httpx

from .chat import ChatService
from .db import Database
from .errors import BrainError, NotFound, Unauthenticated, Unavailable, ValidationFailure
from .inference import InferenceProvider
from .security import AuthContext
from .util import new_id, now_utc, to_iso


class TelegramTransport:
    def __init__(self, bot_token: str, *, base_url: str = "https://api.telegram.org", transport: httpx.BaseTransport | None = None, timeout: float = 10.0):
        if not bot_token:
            raise ValueError("bot_token is required")
        self._token = bot_token
        self._base_url = base_url.rstrip("/")
        self._client = httpx.Client(timeout=timeout, transport=transport)

    def send_message(self, chat_id: str, text: str) -> None:
        try:
            response = self._client.post(f"{self._base_url}/bot{self._token}/sendMessage", json={"chat_id": chat_id, "text": text, "disable_web_page_preview": True})
            if response.status_code >= 400:
                raise Unavailable("Telegram delivery failed")
            data = response.json()
            if not isinstance(data, dict) or data.get("ok") is not True:
                raise Unavailable("Telegram delivery failed")
        except Unavailable:
            raise
        except Exception:
            raise Unavailable("Telegram delivery failed")


@dataclass
class TelegramService:
    db: Database
    chats: ChatService
    transport: TelegramTransport
    webhook_secret: str
    chat_agents: dict[str, str]
    principals_by_user: dict[str, AuthContext]
    provider: InferenceProvider
    clock: Callable[[], datetime] = now_utc

    def verify_secret(self, header_value: str | None) -> None:
        if not self.webhook_secret or not header_value or not hmac.compare_digest(self.webhook_secret, header_value):
            raise Unauthenticated("Invalid Telegram webhook secret")

    def _status(self, update_id: int, status: str, *, reply_text: str | None = None, error_code: str | None = None) -> None:
        now = to_iso(self.clock())
        with self.db.tx() as conn:
            conn.execute("UPDATE telegram_updates SET status=?, reply_text=COALESCE(?,reply_text), error_code=?, updated_at=? WHERE update_id=?", (status, reply_text, error_code, now, update_id))

    def _send(self, update_id: int, row, text: str) -> dict:
        try:
            self.transport.send_message(row["chat_id"], text)
            self._status(update_id, "SENT")
            return {"ok": True, "duplicate": True, "status": "SENT", "update_id": update_id}
        except Exception:
            self._status(update_id, "REPLY_FAILED", error_code="TELEGRAM_SEND_FAILED")
            raise Unavailable("Telegram reply delivery failed")

    def handle_update(self, update: dict, secret_header: str | None) -> dict:
        self.verify_secret(secret_header)
        if not isinstance(update, dict) or not isinstance(update.get("update_id"), int):
            raise ValidationFailure("invalid Telegram update")
        update_id = int(update["update_id"])
        message = update.get("message") if isinstance(update.get("message"), dict) else {}
        chat = message.get("chat") if isinstance(message.get("chat"), dict) else {}
        user = message.get("from") if isinstance(message.get("from"), dict) else {}
        chat_id = str(chat.get("id")) if chat.get("id") is not None else None
        user_id = str(user.get("id")) if user.get("id") is not None else None
        message_id = message.get("message_id") if isinstance(message.get("message_id"), int) else None
        now = to_iso(self.clock())
        with self.db.tx() as conn:
            cur = conn.execute("INSERT INTO telegram_updates (update_id,chat_id,message_id,user_id,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(update_id) DO NOTHING",
                               (update_id, chat_id, message_id, user_id, "RECEIVED", now, now))
            if cur.rowcount == 0:
                existing = conn.execute("SELECT * FROM telegram_updates WHERE update_id=?", (update_id,)).fetchone()
                if existing["status"] == "REPLY_FAILED" and existing["reply_text"]:
                    retry = dict(existing)
                else:
                    return {"ok": True, "duplicate": True, "status": existing["status"], "update_id": update_id}
            else:
                retry = None
        if retry is not None:
            return self._send(update_id, retry, retry["reply_text"])

        if not chat_id or chat_id not in self.chat_agents or not user_id or user_id not in self.principals_by_user:
            self._status(update_id, "IGNORED_NOT_ALLOWED")
            return {"ok": True, "duplicate": False, "status": "IGNORED_NOT_ALLOWED", "update_id": update_id}
        text = message.get("text")
        if not isinstance(text, str) or not text.strip() or len(text) > 4000:
            self._status(update_id, "IGNORED_UNSUPPORTED")
            return {"ok": True, "duplicate": False, "status": "IGNORED_UNSUPPORTED", "update_id": update_id}
        principal_ctx = self.principals_by_user[user_id]
        agent_id = self.chat_agents[chat_id]
        with self.db.read() as conn:
            binding = conn.execute("SELECT * FROM telegram_chats WHERE chat_id=?", (chat_id,)).fetchone()
        if binding is None:
            conversation = self.chats.create_conversation(principal_ctx, agent_id, f"Telegram chat {chat_id}")
            try:
                with self.db.tx() as conn:
                    conn.execute("INSERT INTO telegram_chats (chat_id,tenant_id,agent_id,conversation_id,created_at) VALUES (?,?,?,?,?)", (chat_id, principal_ctx.principal.tenant_id, agent_id, conversation["id"], now))
                    conversation_id = conversation["id"]
            except Exception:
                with self.db.read() as conn:
                    existing = conn.execute("SELECT * FROM telegram_chats WHERE chat_id=?", (chat_id,)).fetchone()
                if existing is None:
                    raise
                conversation_id = existing["conversation_id"]
        else:
            conversation_id = binding["conversation_id"]
        try:
            result = self.chats.send_message(principal_ctx, conversation_id, text.strip(), self.provider)
        except BrainError as exc:
            self._status(update_id, "FAILED", error_code=exc.code)
            return {"ok": True, "duplicate": False, "status": "FAILED", "error_code": exc.code, "update_id": update_id}
        assistant = result.get("assistant_message")
        if assistant is None:
            run_state = result["run"].state if hasattr(result["run"], "state") else result["run"].get("state")
            status = "MODEL_UNAVAILABLE" if run_state == "FAILED" else "NO_REPLY"
            self._status(update_id, status)
            return {"ok": True, "duplicate": False, "status": status, "update_id": update_id}
        reply = str(assistant["content"])[:4096]
        try:
            self.transport.send_message(chat_id, reply)
        except Exception:
            self._status(update_id, "REPLY_FAILED", reply_text=reply, error_code="TELEGRAM_SEND_FAILED")
            raise Unavailable("Telegram reply delivery failed")
        self._status(update_id, "SENT", reply_text=reply)
        return {"ok": True, "duplicate": False, "status": "SENT", "update_id": update_id}
