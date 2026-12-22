from __future__ import annotations

from fastapi.testclient import TestClient
import pytest

from auterra_brain.api import create_app
from auterra_brain.errors import Unauthenticated, Unavailable
from auterra_brain.inference import InferenceRequest, InferenceResponse
from auterra_brain.telegram import TelegramService, TelegramTransport
from auterra_brain.transcription import TranscriptResult, TranscriptionUnavailable

SECRET = "webhook-secret-test"


class FixedInference:
    def complete(self, request: InferenceRequest) -> InferenceResponse:
        return InferenceResponse(text="Telegram grounded reply", model="test/telegram")


class FakeTransport:
    def __init__(self):
        self.sent = []
        self.fail_next = False
        self.files = {}
        self.fail_download = False

    def send_message(self, chat_id, text):
        self.sent.append((chat_id, text))
        if self.fail_next:
            self.fail_next = False
            raise Unavailable("simulated send failure")

    def get_file(self, file_id):
        if file_id not in self.files:
            raise Unavailable("unknown file")
        return file_id

    def download_file(self, file_path, max_bytes):
        if self.fail_download:
            raise Unavailable("download failed")
        content = self.files[file_path]
        if len(content) > max_bytes:
            raise __import__("auterra_brain.telegram", fromlist=["TelegramFileTooLarge"]).TelegramFileTooLarge("too large")
        return content


def service(runtime, transport, *, provider=None, chat="-100", user="42", docs=False, transcriber=None):
    return TelegramService(runtime.db, runtime.chat, transport, SECRET, {chat: "executive"}, {user: runtime.authenticator.resolve("tok-owner")}, provider or FixedInference(), documents=runtime.documents if docs else None, transcriber=transcriber)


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


def test_telegram_transport_getfile_and_download_contract():
    import httpx
    seen = []

    def handler(request):
        seen.append(str(request.url))
        if request.url.path.endswith("/getFile"):
            return httpx.Response(200, json={"ok": True, "result": {"file_id": "f1", "file_path": "documents/file_1.txt"}})
        return httpx.Response(200, content=b"file bytes")

    tr = TelegramTransport("secret-bot-token", transport=httpx.MockTransport(handler))
    path = tr.get_file("f1")
    assert path == "documents/file_1.txt"
    assert tr.download_file(path, max_bytes=100) == b"file bytes"
    assert seen[0].endswith("/botsecret-bot-token/getFile") and seen[1].endswith("/file/botsecret-bot-token/documents/file_1.txt")
    with pytest.raises(Exception) as exc:
        tr.download_file(path, max_bytes=2)
    assert exc.value.__class__.__name__ == "TelegramFileTooLarge"


def test_telegram_document_ingestion_quarantine_and_dedupe(runtime, ctx):
    transport = FakeTransport()
    transport.files["doc-1"] = b"Telegram invoice SKU-9 total 5000"
    svc = service(runtime, transport, docs=True)
    update_doc = {"update_id": 6001, "message": {"message_id": 77, "chat": {"id": -100}, "from": {"id": 42}, "document": {"file_id": "doc-1", "file_name": "invoice.txt", "mime_type": "text/plain", "file_size": 39}}}
    result = svc.handle_update(update_doc, SECRET)
    assert result["status"] == "SENT" and result["extraction_status"] == "READY" and result.get("document_id")
    assert "карантин" in transport.sent[-1][1]
    docs = runtime.documents.list_documents(ctx)
    assert len(docs) == 1 and docs[0]["status"] == "QUARANTINED" and docs[0]["extraction_status"] == "READY"
    assert docs[0]["trust_state"] == "untrusted" and docs[0]["filename"] == "invoice.txt"
    assert runtime.documents.get_content(ctx, docs[0]["id"]) == transport.files["doc-1"]
    # repeated Telegram update must not create second document
    dup = svc.handle_update(update_doc, SECRET)
    assert dup["duplicate"] is True and len(runtime.documents.list_documents(ctx)) == 1
    # photo with no OCR configured -> saved quarantined, extraction unavailable, honest reply
    transport.files["photo-1"] = b"\xff\xd8fakejpeg"
    photo_update = {"update_id": 6002, "message": {"message_id": 78, "chat": {"id": -100}, "from": {"id": 42}, "photo": [{"file_id": "photo-1", "width": 100, "height": 100, "file_size": 10}]}}
    photo_result = svc.handle_update(photo_update, SECRET)
    assert photo_result["status"] == "SENT" and photo_result["extraction_status"] == "UNAVAILABLE"
    assert "UNAVAILABLE" in transport.sent[-1][1]
    assert len(runtime.documents.list_documents(ctx)) == 2


def test_telegram_document_rejects_too_large_and_download_errors(runtime, ctx):
    transport = FakeTransport()
    svc = service(runtime, transport, docs=True)
    too_big = {"update_id": 6101, "message": {"message_id": 79, "chat": {"id": -100}, "from": {"id": 42}, "document": {"file_id": "x", "file_name": "big.pdf", "mime_type": "application/pdf", "file_size": 99_000_000}}}
    assert svc.handle_update(too_big, SECRET)["status"] == "IGNORED_TOO_LARGE"
    transport.fail_download = True
    transport.files["f1"] = b"data"
    failed = {"update_id": 6102, "message": {"message_id": 80, "chat": {"id": -100}, "from": {"id": 42}, "document": {"file_id": "f1", "file_name": "a.txt", "mime_type": "text/plain", "file_size": 4}}}
    assert svc.handle_update(failed, SECRET)["error_code"] == "TELEGRAM_FILE_DOWNLOAD_FAILED"
    transport.fail_download = False
    bad_mime = {"update_id": 6103, "message": {"message_id": 81, "chat": {"id": -100}, "from": {"id": 42}, "document": {"file_id": "f1", "file_name": "a.exe", "mime_type": "application/x-msdownload", "file_size": 4}}}
    assert svc.handle_update(bad_mime, SECRET)["error_code"] == "VALIDATION_FAILED"
    assert runtime.documents.list_documents(ctx) == []


class FixedTranscriber:
    def transcribe(self, content, mime, filename):
        assert content == b"fakeogg" and mime == "audio/ogg"
        return TranscriptResult(text="голосовая заявка SKU-77", meta={"provider": "fake"})


class UnavailableTranscriber:
    def transcribe(self, content, mime, filename):
        raise TranscriptionUnavailable("not installed")


def test_telegram_voice_transcription_into_quarantined_text_document(runtime, ctx):
    transport = FakeTransport()
    transport.files["voice-1"] = b"fakeogg"
    svc = service(runtime, transport, docs=True, transcriber=FixedTranscriber())
    voice_update = {"update_id": 7001, "message": {"message_id": 90, "chat": {"id": -100}, "from": {"id": 42}, "voice": {"file_id": "voice-1", "mime_type": "audio/ogg", "file_size": 7}}}
    result = svc.handle_update(voice_update, SECRET)
    assert result["status"] == "SENT" and result.get("document_id") and "расшифровано" in transport.sent[-1][1] and "SKU-77" in transport.sent[-1][1]
    docs = runtime.documents.list_documents(ctx)
    assert len(docs) == 1 and docs[0]["filename"] == "telegram-voice-90.txt" and docs[0]["status"] == "QUARANTINED" and docs[0]["extraction_status"] == "READY"
    assert runtime.documents.get_content(ctx, docs[0]["id"]).decode("utf-8") == "голосовая заявка SKU-77"
    dup = svc.handle_update(voice_update, SECRET)
    assert dup["duplicate"] is True and len(runtime.documents.list_documents(ctx)) == 1
    # unavailable whisper: no fake transcript document created
    transport.files["voice-2"] = b"fakeogg"
    bad = service(runtime, transport, docs=True, transcriber=UnavailableTranscriber())
    unavailable = bad.handle_update({"update_id": 7002, "message": {"message_id": 91, "chat": {"id": -100}, "from": {"id": 42}, "voice": {"file_id": "voice-2", "mime_type": "audio/ogg"}}}, SECRET)
    assert unavailable["status"] == "TRANSCRIPTION_UNAVAILABLE" and len(runtime.documents.list_documents(ctx)) == 1
    no_transcriber = service(runtime, transport, docs=True)
    ignored = no_transcriber.handle_update({"update_id": 7003, "message": {"message_id": 92, "chat": {"id": -100}, "from": {"id": 42}, "voice": {"file_id": "voice-2", "mime_type": "audio/ogg"}}}, SECRET)
    assert ignored["status"] == "IGNORED_UNSUPPORTED"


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
