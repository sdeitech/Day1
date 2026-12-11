"""Builders for structured agent messages. Status facts come only from DB rows."""
from __future__ import annotations

from typing import Any

from app.core.timeutil import fmt_money
from app.domains.common.contracts import Option


def text(t: str) -> dict[str, Any]:
    return {"type": "text", "text": t}


def options_msg(booking: dict, options: list[Option], intro: str, purpose: str = "CREATE") -> dict[str, Any]:
    return {
        "type": "options", "text": intro, "booking_id": str(booking["id"]),
        "option_set_id": str(booking["options_set_id"]), "purpose": purpose, "domain": booking["domain_id"],
        "options": [{**o.model_dump(exclude={"data"}), "price": fmt_money(o.price_minor, o.currency)} for o in options],
    }


def confirmation_msg(conf: dict, intro: str) -> dict[str, Any]:
    s = conf["summary"]
    return {
        "type": "confirmation", "text": intro, "confirmation_id": str(conf["id"]),
        "booking_id": str(conf["booking_id"]), "operation": conf["operation_type"],
        "details_hash": conf["details_hash"], "title": s["title"], "rows": s["rows"], "terms": s["terms"],
        "total": s.get("total"), "is_mock": s.get("is_mock", True), "expires_at": conf["expires_at"].isoformat(),
    }


def status_msg(booking: dict, t: str) -> dict[str, Any]:
    return {
        "type": "booking_status", "text": t, "booking_id": str(booking["id"]), "status": booking["status"],
        "payment_status": booking["payment_status"], "provider_reference": booking["provider_reference"],
        "domain": booking["domain_id"], "title": booking["title"],
    }
