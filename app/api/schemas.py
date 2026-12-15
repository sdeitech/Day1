"""Typed API request and response validators."""

from __future__ import annotations

from typing import Any

from app.tools.base import FieldSpec, validate_payload

CHAT_REQUEST_SCHEMA: dict[str, FieldSpec] = {
    "user_id": FieldSpec(type=str, non_empty=True),
    "session_id": FieldSpec(type=str, required=False, non_empty=True),
    "message": FieldSpec(type=str, non_empty=True),
}

EXECUTE_REQUEST_SCHEMA: dict[str, FieldSpec] = {
    "user_id": FieldSpec(type=str, non_empty=True),
    "session_id": FieldSpec(type=str, required=False, non_empty=True),
    "message": FieldSpec(type=str, non_empty=True),
    "confirmed": FieldSpec(type=bool, required=False),
}

CONFIRM_CANCEL_SCHEMA: dict[str, FieldSpec] = {
    "user_id": FieldSpec(type=str, non_empty=True),
}


def validate_chat_request(body: dict[str, Any]) -> dict[str, Any]:
    return validate_payload(CHAT_REQUEST_SCHEMA, body, label="chat_request")


def validate_execute_request(body: dict[str, Any]) -> dict[str, Any]:
    return validate_payload(EXECUTE_REQUEST_SCHEMA, body, label="execute_request")


def validate_confirm_request(body: dict[str, Any]) -> dict[str, Any]:
    return validate_payload(CONFIRM_CANCEL_SCHEMA, body, label="confirm_request")
