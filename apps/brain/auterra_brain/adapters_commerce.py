"""Commerce adapters: 1C:Enterprise (OData + signed push), Kaspi.kz, Ozon Seller and Wildberries marketplace APIs.

Order pulls turn provider orders into analytics facts. Only provider-confirmed completed/delivered orders become
``sale.confirmed`` (revenue); newly placed orders are ``order.placed`` and never count as revenue.
"""
from __future__ import annotations

from datetime import datetime, timezone
import hashlib
import hmac
import re
from typing import Any, Mapping

from .errors import ValidationFailure
from .integrations import SIGNATURE_WINDOW_SECONDS, Command, Fact, InboundEvent, IntegrationError, Link, require_signature
from .util import from_iso, to_iso

_SKU = re.compile(r"^[A-Za-z0-9._/-]{1,64}$")
_INN = re.compile(r"^\d{10,12}$")
NUMERIC_CURRENCY = {"398": "KZT", "643": "RUB", "840": "USD", "933": "BYN", "417": "KGS", "860": "UZS"}


def _since(args: dict) -> dict:
    try:
        return {"since": to_iso(from_iso(str(args.get("since", ""))))}
    except Exception:
        raise ValidationFailure("since must be an ISO-8601 UTC timestamp") from None


def _minor(amount: Any) -> int:
    try:
        return int(round(float(amount) * 100))
    except (TypeError, ValueError):
        raise IntegrationError("BAD_RESPONSE", False) from None


def verify_hmac_push(link: Link, headers: Mapping[str, str], raw: bytes, secret_name: str = "webhook_secret") -> None:
    """AUTERRA push contract: X-Auterra-Timestamp + hex HMAC-SHA256(secret, f"{ts}." + body) in X-Auterra-Signature."""
    ts, signature, secret = headers.get("x-auterra-timestamp", ""), headers.get("x-auterra-signature", ""), link.secrets.get(secret_name, "")
    if not ts.isdigit() or abs(int(link.clock().timestamp()) - int(ts)) > SIGNATURE_WINDOW_SECONDS or not secret:
        require_signature(False)
    expected = hmac.new(secret.encode(), ts.encode() + b"." + raw, hashlib.sha256).hexdigest()
    require_signature(hmac.compare_digest(expected, signature))


class OneC:
    id, title, category = "1c", "1С:Предприятие", "ERP"
    secrets = ("username", "password", "webhook_secret")
    config_fields = ("base_url",)
    pull_command = None
    inbound = True

    def __init__(self):
        self.commands = {
            "catalog.lookup": Command("catalog.lookup", "Найти номенклатуру по артикулу", self._lookup_args, writes=False),
            "order.create": Command("order.create", "Создать заказ клиента", self._order_args),
        }

    @staticmethod
    def _lookup_args(args: dict) -> dict:
        sku = args.get("sku")
        if not isinstance(sku, str) or not _SKU.match(sku):
            raise ValidationFailure("sku must be 1..64 of [A-Za-z0-9._/-]")
        return {"sku": sku}

    @staticmethod
    def _order_args(args: dict) -> dict:
        external_id, inn, lines = args.get("external_id"), args.get("customer_inn"), args.get("lines")
        if not isinstance(external_id, str) or not 1 <= len(external_id) <= 64:
            raise ValidationFailure("external_id is required")
        if not isinstance(inn, str) or not _INN.match(inn):
            raise ValidationFailure("customer_inn must be 10..12 digits")
        if not isinstance(lines, list) or not 1 <= len(lines) <= 200:
            raise ValidationFailure("lines must contain 1..200 items")
        clean = []
        for line in lines:
            sku, qty, price = (line or {}).get("sku"), (line or {}).get("qty"), (line or {}).get("price_minor")
            if not isinstance(sku, str) or not _SKU.match(sku) or not isinstance(qty, int) or isinstance(qty, bool) or qty < 1 \
                    or not isinstance(price, int) or isinstance(price, bool) or price < 0:
                raise ValidationFailure("each line needs sku, positive integer qty and non-negative integer price_minor")
            clean.append({"sku": sku, "qty": qty, "price_minor": price})
        return {"external_id": external_id, "customer_inn": inn, "lines": clean}

    def _call(self, link: Link, method: str, path: str, **kw) -> Any:
        return link.http(method, link.config["base_url"] + path, auth=(link.secrets["username"], link.secrets["password"]), params={"$format": "json", **kw.pop("params", {})}, **kw)

    def health(self, link: Link) -> None:
        self._call(link, "GET", "/")

    def execute(self, link: Link, command: str, args: dict) -> dict:
        if command == "catalog.lookup":
            body = self._call(link, "GET", "/Catalog_Номенклатура", params={"$filter": f"Артикул eq '{args['sku']}'", "$top": "5", "$select": "Ref_Key,Description,Артикул"})
            return {"items": [{"ref": i.get("Ref_Key"), "name": i.get("Description"), "sku": i.get("Артикул")} for i in body.get("value", [])]}
        if command == "order.create":
            doc = {"Number": args["external_id"], "ИННКонтрагента": args["customer_inn"],
                   "Товары": [{"Артикул": l["sku"], "Количество": l["qty"], "Цена": l["price_minor"] / 100} for l in args["lines"]]}
            body = self._call(link, "POST", "/Document_ЗаказКлиента", json_body=doc)
            return {"ref": body.get("Ref_Key")}
        raise IntegrationError("UNKNOWN_COMMAND", False)

    def verify(self, link: Link, headers: Mapping[str, str], raw: bytes) -> None:
        verify_hmac_push(link, headers, raw)

    def parse(self, payload: Any) -> list[InboundEvent]:
        events = payload.get("events") if isinstance(payload, dict) else None
        if not isinstance(events, list) or len(events) > 500:
            raise ValidationFailure("events must be a list of up to 500 items")
        out = []
        for e in events:
            kind = str((e or {}).get("type", ""))
            if kind not in {"order.status_changed", "stock.changed", "payment.received"} or not isinstance(e.get("id"), str):
                raise ValidationFailure("unsupported 1C event")
            data = e.get("data") if isinstance(e.get("data"), dict) else {}
            out.append(InboundEvent(e["id"][:128], kind, {k: data[k] for k in ("order", "status", "sku", "warehouse", "qty", "amount", "currency") if k in data}))
        return out


class _Marketplace:
    category = "Маркетплейсы"
    config_fields: tuple[str, ...] = ()
    pull_command = "orders.pull"
    inbound = False

    def __init__(self):
        self.commands = {"orders.pull": Command("orders.pull", "Синхронизировать заказы", _since, writes=False)}

    def verify(self, link: Link, headers: Mapping[str, str], raw: bytes) -> None:
        raise IntegrationError("NO_INBOUND", False)

    def parse(self, payload: Any) -> list[InboundEvent]:
        return []


class Kaspi(_Marketplace):
    id, title = "kaspi", "Kaspi.kz"
    secrets = ("api_token",)
    base = "https://kaspi.kz/shop/api/v2"

    def _get(self, link: Link, params: dict) -> Any:
        return link.http("GET", self.base + "/orders", params=params, headers={"X-Auth-Token": link.secrets["api_token"], "Accept": "application/vnd.api+json"})

    def health(self, link: Link) -> None:
        self._get(link, {"page[number]": 0, "page[size]": 1, "filter[orders][state]": "NEW", "filter[orders][creationDate][$ge]": int(link.clock().timestamp() * 1000) - 86_400_000})

    def execute(self, link: Link, command: str, args: dict) -> dict:
        since_ms = int(from_iso(args["since"]).timestamp() * 1000)
        body = self._get(link, {"page[number]": 0, "page[size]": 100, "filter[orders][state]": "ARCHIVE", "filter[orders][status]": "COMPLETED",
                                "filter[orders][creationDate][$ge]": since_ms})
        facts = []
        for order in body.get("data", []):
            attrs = order.get("attributes") or {}
            created = datetime.fromtimestamp(int(attrs.get("creationDate", 0)) / 1000, tz=timezone.utc)
            facts.append(Fact(f"kaspi:{order.get('id')}:COMPLETED", "sale.confirmed", to_iso(created), _minor(attrs.get("totalPrice")), "KZT", {"order_code": str(attrs.get("code", ""))[:40]}))
        return {"facts": facts}


class Ozon(_Marketplace):
    id, title = "ozon", "Ozon Seller"
    secrets = ("client_id", "api_key")
    base = "https://api-seller.ozon.ru"

    def _post(self, link: Link, path: str, body: dict) -> Any:
        return link.http("POST", self.base + path, json_body=body, headers={"Client-Id": link.secrets["client_id"], "Api-Key": link.secrets["api_key"]})

    def health(self, link: Link) -> None:
        self._post(link, "/v1/warehouse/list", {})

    def execute(self, link: Link, command: str, args: dict) -> dict:
        body = self._post(link, "/v3/posting/fbs/list", {"dir": "ASC", "limit": 100, "offset": 0,
                                                        "filter": {"since": args["since"], "to": to_iso(link.clock()), "status": "delivered"}})
        facts = []
        for p in (body.get("result") or {}).get("postings", []):
            products = p.get("products") or []
            total = sum(_minor(x.get("price")) * int(x.get("quantity", 1)) for x in products)
            currency = (products[0].get("currency_code") if products else None) or "RUB"
            facts.append(Fact(f"ozon:{p.get('posting_number')}:delivered", "sale.confirmed", str(p.get("in_process_at") or args["since"]), total, currency, {}))
        return {"facts": facts}


class Wildberries(_Marketplace):
    id, title = "wildberries", "Wildberries"
    secrets = ("api_token",)
    base = "https://marketplace-api.wildberries.ru"

    def health(self, link: Link) -> None:
        link.http("GET", self.base + "/ping", headers={"Authorization": link.secrets["api_token"]})

    def execute(self, link: Link, command: str, args: dict) -> dict:
        body = link.http("GET", self.base + "/api/v3/orders", headers={"Authorization": link.secrets["api_token"]},
                         params={"limit": 1000, "next": 0, "dateFrom": int(from_iso(args["since"]).timestamp())})
        facts = []
        for o in body.get("orders", []):
            currency = NUMERIC_CURRENCY.get(str(o.get("currencyCode")))
            amount = o.get("price")
            facts.append(Fact(f"wildberries:{o.get('id')}:placed", "order.placed", str(o.get("createdAt")), int(amount) if currency and isinstance(amount, int) else None,
                              currency if isinstance(amount, int) else None, {}))
        return {"facts": facts}
