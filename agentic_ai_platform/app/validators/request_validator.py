"""Validates everything that comes in: API requests, API keys and rate limits, and the field
values (dates, times, party sizes...) the LLM extracts from user messages."""
from __future__ import annotations

import hmac
import re
from datetime import date, datetime
from functools import wraps
from zoneinfo import ZoneInfo

from flask import current_app, jsonify, request
from pydantic import BaseModel, Field

# ---------------------------------------------------------------- request bodies


class ChatRequest(BaseModel):
    conversation_id: str | None = Field(default=None, max_length=64)
    user_id: str = Field(min_length=1, max_length=64)
    message: str = Field(min_length=1, max_length=4000)
    llm_provider: str | None = Field(default=None, max_length=32)


class ExecuteRequest(BaseModel):
    conversation_id: str = Field(min_length=1, max_length=64)
    task_id: str = Field(min_length=1, max_length=64)
    user_id: str = Field(min_length=1, max_length=64)
    confirm: bool


class CreateConversationRequest(BaseModel):
    user_id: str = Field(min_length=1, max_length=64)


def json_body() -> dict:
    body = request.get_json(silent=True)
    return body if isinstance(body, dict) else {}


# ---------------------------------------------------------------- authentication + rate limiting


def require_api_key(fn):
    """Checks X-API-Key when API_KEYS is configured, then applies a per-client rate limit."""

    @wraps(fn)
    def wrapper(*args, **kwargs):
        keys: set[str] = current_app.config["API_KEYS"]
        supplied = request.headers.get("X-API-Key", "")
        if keys and not any(hmac.compare_digest(supplied, k) for k in keys):
            return jsonify({"success": False, "error": "unauthorized"}), 401
        limit = current_app.config["RATE_LIMIT_PER_MINUTE"]
        if limit > 0:
            client = supplied or request.remote_addr or "anonymous"
            if current_app.extensions["agent"].store.incr(f"rl:{client}", 60) > limit:
                return jsonify({"success": False, "error": "rate_limited"}), 429
        return fn(*args, **kwargs)

    return wrapper


# ---------------------------------------------------------------- field values from user messages


class FieldValidationError(ValueError):
    pass


def today(tz: str) -> date:
    return datetime.now(ZoneInfo(tz)).date()


def validate_value(ftype: str, raw: str, tz: str = "UTC"):
    """The LLM proposes a value; this decides whether it is acceptable and normalises it."""
    v = (raw or "").strip()
    if not v:
        raise FieldValidationError("value is empty")

    if ftype == "string":
        if len(v) > 120:
            raise FieldValidationError("value is too long")
        return v

    if ftype == "date":
        try:
            d = date.fromisoformat(v)
        except ValueError:
            raise FieldValidationError("I couldn't understand that date")
        if d < today(tz):
            raise FieldValidationError("that date is in the past")
        if (d - today(tz)).days > 365:
            raise FieldValidationError("that date is more than a year away")
        return d.isoformat()

    if ftype == "time":
        m = re.fullmatch(r"(\d{1,2}):(\d{2})", v)
        if not m or int(m.group(1)) > 23 or int(m.group(2)) > 59:
            raise FieldValidationError("I couldn't understand that time")
        return f"{int(m.group(1)):02d}:{m.group(2)}"

    if ftype == "party_size":
        try:
            n = int(float(v))
        except ValueError:
            raise FieldValidationError("I need a number of people")
        if not 1 <= n <= 20:
            raise FieldValidationError("party size must be between 1 and 20")
        return n

    if ftype == "country":
        c = v.upper()
        if not re.fullmatch(r"[A-Z]{2}", c):
            raise FieldValidationError("please use a 2-letter country code like IN or US")
        return c

    if ftype == "currency":
        c = v.upper()
        if not re.fullmatch(r"[A-Z]{3}", c):
            raise FieldValidationError("please use a 3-letter currency code like USD or INR")
        return c

    if ftype == "amount":
        try:
            a = float(v.replace(",", ""))
        except ValueError:
            raise FieldValidationError("I need a numeric amount")
        if a <= 0 or a > 1e12:
            raise FieldValidationError("amount must be positive")
        return a

    raise FieldValidationError(f"unknown field type {ftype}")
