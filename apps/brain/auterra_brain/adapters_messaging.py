"""Messaging and logistics adapters: WhatsApp Cloud API, Chatwoot, Traccar GPS, SMTP e-mail and SMS (Mobizon).

Inbound payloads are reduced to the minimal business fields automations need; raw provider payloads are not stored.
"""
from __future__ import annotations

from email.message import EmailMessage
import hashlib
import hmac
import re
import smtplib
from typing import Any, Mapping

from .errors import NotFound, ValidationFailure
from .integrations import SIGNATURE_WINDOW_SECONDS, Command, InboundEvent, IntegrationError, Link, require_signature

_PHONE = re.compile(r"^\d{10,15}$")
_EMAIL = re.compile(r"^[^@\s<>\"',;]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,24}$")
GPS_EVENTS = {"geofenceEnter", "geofenceExit", "deviceOverspeed", "alarm", "ignitionOn", "ignitionOff", "deviceOffline", "deviceOnline"}


def _text(args: dict, key: str, limit: int, *, single_line: bool = False) -> str:
    value = args.get(key)
    if not isinstance(value, str) or not value.strip() or len(value) > limit or (single_line and any(c in value for c in "\r\n")):
        raise ValidationFailure(f"{key} must be non-empty text up to {limit} characters" + (" on one line" if single_line else ""))
    return value.strip()


def _phone_text(args: dict) -> dict:
    to = str(args.get("to", "")).lstrip("+")
    if not _PHONE.match(to):
        raise ValidationFailure("to must be an international phone number of 10..15 digits")
    return {"to": to, "text": _text(args, "text", 1000)}


class _NoInbound:
    inbound = False

    def verify(self, link: Link, headers: Mapping[str, str], raw: bytes) -> None:
        raise IntegrationError("NO_INBOUND", False)

    def parse(self, payload: Any) -> list[InboundEvent]:
        return []


class WhatsApp:
    id, title, category = "whatsapp", "WhatsApp Business (Cloud API)", "Коммуникации"
    secrets = ("access_token", "app_secret", "verify_token")
    config_fields = ("phone_number_id",)
    pull_command = None
    inbound = True
    base = "https://graph.facebook.com/v20.0"

    def __init__(self):
        self.commands = {"message.send": Command("message.send", "Отправить сообщение", _phone_text)}

    def _auth(self, link: Link) -> dict:
        return {"Authorization": f"Bearer {link.secrets['access_token']}"}

    def health(self, link: Link) -> None:
        link.http("GET", f"{self.base}/{link.config['phone_number_id']}", headers=self._auth(link), params={"fields": "id"})

    def execute(self, link: Link, command: str, args: dict) -> dict:
        body = link.http("POST", f"{self.base}/{link.config['phone_number_id']}/messages", headers=self._auth(link),
                         json_body={"messaging_product": "whatsapp", "to": args["to"], "type": "text", "text": {"body": args["text"]}})
        return {"message_id": ((body.get("messages") or [{}])[0]).get("id")}

    def handshake(self, link: Link, params: Mapping[str, str]) -> str:
        expected = link.secrets.get("verify_token", "")
        if params.get("hub.mode") != "subscribe" or not expected or not hmac.compare_digest(params.get("hub.verify_token", ""), expected):
            raise NotFound("integration not found")
        return params.get("hub.challenge", "")[:200]

    def verify(self, link: Link, headers: Mapping[str, str], raw: bytes) -> None:
        expected = "sha256=" + hmac.new(link.secrets.get("app_secret", "").encode(), raw, hashlib.sha256).hexdigest()
        require_signature(bool(link.secrets.get("app_secret")) and hmac.compare_digest(expected, headers.get("x-hub-signature-256", "")))

    def parse(self, payload: Any) -> list[InboundEvent]:
        if not isinstance(payload, dict) or payload.get("object") != "whatsapp_business_account":
            raise ValidationFailure("unexpected WhatsApp payload")
        out = []
        for entry in payload.get("entry") or []:
            for change in entry.get("changes") or []:
                value = change.get("value") or {}
                names = {c.get("wa_id"): (c.get("profile") or {}).get("name") for c in value.get("contacts") or []}
                for m in value.get("messages") or []:
                    text = (m.get("text") or {}).get("body") if m.get("type") == "text" else None
                    out.append(InboundEvent(str(m.get("id"))[:128], "message.received",
                                            {"from": m.get("from"), "name": names.get(m.get("from")), "type": m.get("type"), "text": (text or "")[:1000]}))
        return out


class Chatwoot:
    id, title, category = "chatwoot", "Chatwoot", "Коммуникации"
    secrets = ("api_token", "webhook_secret")
    config_fields = ("base_url", "account_id")
    pull_command = None
    inbound = True

    def __init__(self):
        self.commands = {"message.send": Command("message.send", "Ответить в диалоге", self._reply_args)}

    @staticmethod
    def _reply_args(args: dict) -> dict:
        cid = args.get("conversation_id")
        if not isinstance(cid, int) or isinstance(cid, bool) or cid < 1:
            raise ValidationFailure("conversation_id must be a positive integer")
        return {"conversation_id": cid, "text": _text(args, "text", 4000)}

    def health(self, link: Link) -> None:
        link.http("GET", f"{link.config['base_url']}/api/v1/profile", headers={"api_access_token": link.secrets["api_token"]})

    def execute(self, link: Link, command: str, args: dict) -> dict:
        body = link.http("POST", f"{link.config['base_url']}/api/v1/accounts/{link.config['account_id']}/conversations/{args['conversation_id']}/messages",
                         headers={"api_access_token": link.secrets["api_token"]}, json_body={"content": args["text"], "message_type": "outgoing", "private": False})
        return {"message_id": body.get("id")}

    def verify(self, link: Link, headers: Mapping[str, str], raw: bytes) -> None:
        ts, secret = headers.get("x-chatwoot-timestamp", ""), link.secrets.get("webhook_secret", "")
        if not ts.isdigit() or abs(int(link.clock().timestamp()) - int(ts)) > SIGNATURE_WINDOW_SECONDS or not secret:
            require_signature(False)
        expected = "sha256=" + hmac.new(secret.encode(), ts.encode() + b"." + raw, hashlib.sha256).hexdigest()
        require_signature(hmac.compare_digest(expected, headers.get("x-chatwoot-signature", "")))

    def parse(self, payload: Any) -> list[InboundEvent]:
        if not isinstance(payload, dict):
            raise ValidationFailure("unexpected Chatwoot payload")
        event = payload.get("event")
        if event == "message_created" and payload.get("message_type") == "incoming":
            conv = payload.get("conversation") or {}
            return [InboundEvent(f"message:{payload.get('id')}", "message.received", {"conversation_id": conv.get("id"), "contact": (payload.get("sender") or {}).get("name"),
                                                                                      "text": str(payload.get("content") or "")[:1000], "inbox": (payload.get("inbox") or {}).get("name")})]
        if event in {"conversation_created", "conversation_status_changed"}:
            return [InboundEvent(f"{event}:{payload.get('id')}:{payload.get('status')}", event.replace("_", "."), {"conversation_id": payload.get("id"), "status": payload.get("status")})]
        return []


class Traccar:
    id, title, category = "traccar", "Traccar GPS", "Логистика"
    secrets = ("api_token", "webhook_token")
    config_fields = ("base_url",)
    pull_command = None
    inbound = True

    def __init__(self):
        self.commands = {"positions.latest": Command("positions.latest", "Последние координаты устройства", self._device_args, writes=False)}

    @staticmethod
    def _device_args(args: dict) -> dict:
        device = args.get("device_id")
        if not isinstance(device, int) or isinstance(device, bool) or device < 1:
            raise ValidationFailure("device_id must be a positive integer")
        return {"device_id": device}

    def _auth(self, link: Link) -> dict:
        return {"Authorization": f"Bearer {link.secrets['api_token']}"}

    def health(self, link: Link) -> None:
        link.http("GET", f"{link.config['base_url']}/api/server", headers=self._auth(link))

    def execute(self, link: Link, command: str, args: dict) -> dict:
        rows = link.http("GET", f"{link.config['base_url']}/api/positions", headers=self._auth(link), params={"deviceId": args["device_id"]})
        return {"positions": [{"device_id": p.get("deviceId"), "lat": p.get("latitude"), "lon": p.get("longitude"), "speed": p.get("speed"), "fix_time": p.get("fixTime")}
                              for p in (rows if isinstance(rows, list) else [])][:10]}

    def verify(self, link: Link, headers: Mapping[str, str], raw: bytes) -> None:
        expected = link.secrets.get("webhook_token", "")
        require_signature(bool(expected) and hmac.compare_digest(expected, headers.get("x-auterra-token", "")))

    def parse(self, payload: Any) -> list[InboundEvent]:
        event = payload.get("event") if isinstance(payload, dict) else None
        if not isinstance(event, dict) or event.get("id") is None:
            raise ValidationFailure("unexpected Traccar payload")
        if event.get("type") not in GPS_EVENTS:
            return []
        position = payload.get("position") or {}
        return [InboundEvent(f"event:{event['id']}", f"gps.{event['type']}", {"device_id": event.get("deviceId"), "device": (payload.get("device") or {}).get("name"),
                                                                             "geofence_id": event.get("geofenceId"), "at": event.get("eventTime"),
                                                                             "lat": position.get("latitude"), "lon": position.get("longitude"), "speed": position.get("speed")})]


class Smtp(_NoInbound):
    id, title, category = "smtp", "Почта (SMTP)", "Уведомления"
    secrets = ("username", "password")
    config_fields = ("host", "port", "from_address")
    pull_command = None

    def __init__(self):
        self.commands = {"email.send": Command("email.send", "Отправить письмо", self._mail_args)}

    @staticmethod
    def _mail_args(args: dict) -> dict:
        to = args.get("to")
        if not isinstance(to, str) or not _EMAIL.match(to):
            raise ValidationFailure("to must be a single e-mail address")
        return {"to": to, "subject": _text(args, "subject", 200, single_line=True), "text": _text(args, "text", 20000)}

    def _session(self, link: Link):
        try:
            port = int(link.config["port"])
        except ValueError:
            raise IntegrationError("BAD_CONFIG", False) from None
        factory = link.smtp_factory or smtplib.SMTP
        try:
            session = factory(link.config["host"], port, timeout=link.timeout)
            session.starttls()
            session.login(link.secrets["username"], link.secrets["password"])
            return session
        except smtplib.SMTPAuthenticationError:
            raise IntegrationError("AUTH_FAILED", False) from None
        except TimeoutError:
            raise IntegrationError("TIMEOUT", True) from None
        except (smtplib.SMTPException, OSError):
            raise IntegrationError("UNREACHABLE", True) from None

    def health(self, link: Link) -> None:
        self._session(link).quit()

    def execute(self, link: Link, command: str, args: dict) -> dict:
        message = EmailMessage()
        message["From"], message["To"], message["Subject"] = link.config["from_address"], args["to"], args["subject"]
        message.set_content(args["text"])
        session = self._session(link)
        try:
            session.send_message(message)
        except smtplib.SMTPRecipientsRefused:
            raise IntegrationError("REJECTED_RECIPIENT", False) from None
        except smtplib.SMTPResponseException as exc:
            raise IntegrationError(f"SMTP_{exc.smtp_code}", exc.smtp_code < 500) from None
        except (smtplib.SMTPException, OSError):
            raise IntegrationError("UNREACHABLE", True) from None
        finally:
            try:
                session.quit()
            except (smtplib.SMTPException, OSError):
                pass
        return {"accepted": True}


class Sms(_NoInbound):
    id, title, category = "sms", "SMS (Mobizon)", "Уведомления"
    secrets = ("api_key",)
    config_fields = ("sender",)
    pull_command = None
    base = "https://api.mobizon.kz/service"

    def __init__(self):
        self.commands = {"sms.send": Command("sms.send", "Отправить SMS", _phone_text)}

    def _call(self, link: Link, path: str, data: dict) -> Any:
        body = link.http("POST", self.base + path, data={**data, "apiKey": link.secrets["api_key"], "output": "json"})
        if not isinstance(body, dict) or body.get("code") != 0:
            raise IntegrationError("PROVIDER_REJECTED", False)
        return body.get("data") or {}

    def health(self, link: Link) -> None:
        self._call(link, "/user/getownbalance", {})

    def execute(self, link: Link, command: str, args: dict) -> dict:
        data = self._call(link, "/message/sendsmsmessage", {"recipient": args["to"], "text": args["text"], "from": link.config["sender"]})
        return {"message_id": data.get("messageId")}
