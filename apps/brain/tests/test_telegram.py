from __future__ import annotations

from fastapi.testclient import TestClient
import pytest

from auterra_brain.api import create_app
from auterra_brain.errors import Unauthenticated, Unavailable
from auterra_brain.inference import InferenceRequest, InferenceResponse
from auterra_brain.telegram import TelegramService, TelegramTransport

SECRET = "webhook-secret-test"


class FixedInference:
    def complete(self, request: InferenceRequest) -> InferenceResponse:
        return InferenceResponse(text="Telegram grounded reply", model="test/telegram")


class FakeTransport:
    def __init__(self):
        self.sent = []
        self.fail_next = False

    def send_message(self, chat_id, text):
        self.sent.append((chat_id, text))
        if self.fail_next:
            self.fail_next = False
            raise Unavailable("simulated send failure")


def service(runtime, transport, *, provider=None, chat="-100", user="42"):
    return TelegramService(runtime.db, runtime.chat, transport, SECRET, {chat: "executive"}, {user: runtime.authenticator.resolve("tok-owner")}, provider or FixedInference())


def update(update_id, *, chat=-100, user=42, text="What is the revenue plan?", message_id=10):
    return {"update_id": update_id, "message": {"message_id": message_id, "chat": {"id": chat, "type": "group"}, "from": {"id": user}, "text": text}}


def test_telegram_group_message_durable_chat_reply_and_dedupe(runtime, ctx):
    transport = FakeTransport()
    svc = service(runtime, transport)
    result = svc.handle_update(update(1001), SECRET)
    assert result["status"] == "SENT" and result["duplicate"] is False
    assert transport.sent == [("-100", "Telegram grounded reply")]
    conv = runtime.chat.list_conversations(ctx)
    assert len(conv) == 1 and conv[0]["title"].startswith("Telegram chat")
    messages = runtime.chat.list_messages(ctx, conv[0]["id"])
    assert [m["sender_type"] for m in messages] == ["USER", "AGENT"]
    # Telegram retry of the same update is deduped.
    dup = svc.handle_update(update(1001), SECRET)
    assert dup["duplicate"] is True and dup["status"] == "SENT" and len(transport.sent) == 1
    # Second distinct message reuses the same conversation.
    second = svc.handle_update(update(1002, text="And next quarter?"), SECRET)
    assert second["status"] == "SENT" and len(runtime.chat.list_conversations(ctx)) == 1
    assert len(runtime.chat.list_messages(ctx, conv[0]["id"])) == 4


def test_telegram_secret_and_allowlist_and_invalid_updates(runtime):
    transport = FakeTransport()
    svc = service(runtime, transport)
    with pytest.raises(Unauthenticated):
        svc.handle_update(update(2001), "wrong")
    with pytest.raises(Unauthenticated):
        svc.handle_update(update(2001), None)
    r = svc.handle_update(update(2002, chat=-999), SECRET)
    assert r["status"] == "IGNORED_NOT_ALLOWED" and transport.sent == []
    r = svc.handle_update(update(2003, user=999), SECRET)
    assert r["status"] == "IGNORED_NOT_ALLOWED"
    r = svc.handle_update({"update_id": 2004, "message": {"message_id": 1, "chat": {"id": -100}, "from": {"id": 42}, "photo": [{"file_id": "x"}]}}, SECRET)
    assert r["status"] == "IGNORED_UNSUPPORTED"
    assert runtime.chat.list_conversations(runtime.authenticator.resolve("tok-owner")) == []
    with pytest.raises(Exception) as exc:
        svc.handle_update({"update_id": "bad"}, SECRET)
    assert exc.value.code == "VALIDATION_FAILED"


def test_telegram_model_unavailable_persists_user_without_fake_reply(runtime, ctx):
    transport = FakeTransport()
    svc = service(runtime, transport, provider=runtime.inference)
    r = svc.handle_update(update(3001), SECRET)
    assert r["status"] == "MODEL_UNAVAILABLE" and transport.sent == []
    conv = runtime.chat.list_conversations(ctx)[0]
    messages = runtime.chat.list_messages(ctx, conv["id"])
    assert len(messages) == 1 and messages[0]["sender_type"] == "USER"


def test_telegram_reply_failure_can_be_retried_without_duplicate_message(runtime, ctx):
    transport = FakeTransport()
    svc = service(runtime, transport)
    transport.fail_next = True
    with pytest.raises(Unavailable):
        svc.handle_update(update(4001), SECRET)
    assert len(transport.sent) == 1
    conv = runtime.chat.list_conversations(ctx)[0]
    assert len(runtime.chat.list_messages(ctx, conv["id"])) == 2
    retry = svc.handle_update(update(4001), SECRET)
    assert retry["duplicate"] is True and retry["status"] == "SENT"
    assert len(transport.sent) == 2 and transport.sent[0] == transport.sent[1]
    assert len(runtime.chat.list_messages(ctx, conv["id"])) == 2


def test_telegram_transport_http_contract():
    seen = {}

    def handler(request):
        seen["url"] = str(request.url)
        seen["payload"] = request.read().decode()
        return __import__("httpx").Response(200, json={"ok": True, "result": {"message_id": 1}})

    import httpx
    tr = TelegramTransport("secret-bot-token", transport=httpx.MockTransport(handler)).send_message("-100", "hello")
    assert seen["url"].endswith("/botsecret-bot-token/sendMessage") and '"-100"' in seen["payload"] and "hello" in seen["payload"]


def test_telegram_webhook_api_secret_and_flow(runtime):
    transport = FakeTransport()
    runtime.telegram = service(runtime, transport)
    with TestClient(create_app(runtime), raise_server_exceptions=False) as c:
        no_secret = c.post("/v1/integrations/telegram/webhook", json=update(5001))
        assert no_secret.status_code == 401
        ok = c.post("/v1/integrations/telegram/webhook", headers={"X-Telegram-Bot-Api-Secret-Token": SECRET}, json=update(5002))
        assert ok.status_code == 200 and ok.json()["status"] == "SENT"
        again = c.post("/v1/integrations/telegram/webhook", headers={"X-Telegram-Bot-Api-Secret-Token": SECRET}, json=update(5002))
        assert again.json()["duplicate"] is True
        unsupported = c.post("/v1/integrations/telegram/webhook", headers={"X-Telegram-Bot-Api-Secret-Token": SECRET}, json={"update_id": 5003, "edited_message": {"text": "ignored"}})
        assert unsupported.status_code == 200 and unsupported.json()["status"] == "IGNORED_NOT_ALLOWED"
