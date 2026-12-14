"""Response generation.

- Live data (weather, rates, news): fixed templates, so the same data always gives the same answer.
- Open questions: the LLM answers from its own knowledge.
- Anything consequential (options, confirmations, booking results) uses fixed templates, so the
  wording can never claim more than the provider confirmed."""
from __future__ import annotations

import hashlib
import json
from datetime import datetime

from app.llm.base_provider import LLMProvider
from app.memory.context_manager import ContextManager
from app.tools.tool_registry import ToolResult

from .planner import TaskType

def _num(x, places: int = 1) -> str:
    """1234.5 -> '1,234.5', 20.0 -> '20' (same input, same text)."""
    text = f"{float(x):,.{places}f}".rstrip("0").rstrip(".")
    return text if text not in ("", "-0") else "0"


def _local_time(iso: str | None) -> str:
    """'2026-12-14T12:15' or '2026-12-14T05:00:00Z' -> '14 Dec, 12:15 PM' (no clock lookup involved)."""
    if not iso:
        return "unknown time"
    try:
        t = datetime.fromisoformat(iso.replace("Z", "+00:00"))
    except ValueError:
        return iso
    return t.strftime("%d %b, %I:%M %p").lstrip("0") + (" UTC" if t.utcoffset() is not None and not t.utcoffset() else "")


PROVIDER_NAMES = {"open-meteo": "Open-Meteo", "frankfurter": "Frankfurter (ECB data)", "newsapi": "NewsAPI"}
ANSWER_CACHE_TTL = 30 * 24 * 3600


def _provider(d: dict) -> str:
    return PROVIDER_NAMES.get(d.get("provider"), d.get("provider") or "the provider")


SANDBOX_NOTE = "Note: bookings currently go to a sandbox provider with test data — no real reservation is made."

ASSISTANT_PROMPT = """You are a knowledgeable, helpful assistant in an agent platform that can also fetch live
weather, exchange rates and news, and book restaurant tables or clinic appointments.
Today is {today}.
Answer from your own knowledge. If the question depends on current information you can't verify
(live scores, today's prices), say so briefly instead of presenting a guess as fact.
Be accurate and as concise as the question allows. Don't end with a menu of offers.
You may use Markdown (lists, **bold**, `code`, code blocks)."""


class ResponseGenerator:
    def __init__(self, context: ContextManager, store=None):
        self.context = context
        self.store = store  # remembers general answers so the same question gets the same answer

    # ------------------------------------------------ LLM-written answers

    def live_data_answer(self, result: ToolResult) -> str:
        """Deterministic: no LLM involved, so the same data always produces the same text."""
        if result.tool == "weather_current":
            return self._weather(result.data)
        if result.tool == "currency_exchange_rate":
            return self._currency(result.data)
        if result.tool == "news_latest":
            return self._news(result.data)
        return json.dumps(result.data, default=str, sort_keys=True)

    def general_answer(self, llm: LLMProvider, history: list[dict]) -> str:
        """LLM answer, made repeatable: the first answer for a given model + prompt + conversation is
        stored, and the same input later returns that stored answer instead of a fresh sample."""
        prompt = ASSISTANT_PROMPT.format(today=self.context.now().strftime("%A, %d %B %Y"))
        key = None
        if self.store is not None:
            fingerprint = json.dumps([getattr(llm, "model", llm.name), prompt, history], sort_keys=True)
            key = "answer:" + hashlib.sha256(fingerprint.encode()).hexdigest()
            cached = self.store.get(key)
            if cached is not None:
                return cached
        text = llm.generate_text(prompt, history, max_tokens=4096)
        if key:
            self.store.set(key, text, ttl=ANSWER_CACHE_TTL)
        return text

    @staticmethod
    def _weather(d: dict) -> str:
        loc = d["location"]
        parts = [loc.get("name"), loc.get("admin1"), loc.get("country")]
        place = ", ".join(x for i, x in enumerate(parts) if x and x not in parts[:i])  # no "Chandigarh, Chandigarh"
        lines = [f"Right now in {place}: {_num(d['temperature_c'])}°C (feels like {_num(d['feels_like_c'])}°C), "
                 f"{d['conditions']}."]
        extras = []
        if d.get("humidity_pct") is not None:
            extras.append(f"humidity {_num(d['humidity_pct'])}%")
        if d.get("wind_kmh") is not None:
            extras.append(f"wind {_num(d['wind_kmh'])} km/h")
        if d.get("precipitation_mm") is not None:
            extras.append(f"precipitation {_num(d['precipitation_mm'])} mm")
        if extras:
            lines.append(", ".join(extras).capitalize() + ".")
        if d.get("today_min_c") is not None and d.get("today_max_c") is not None:
            today = f"Today: {_num(d['today_min_c'])}–{_num(d['today_max_c'])}°C"
            if d.get("today_precip_probability_pct") is not None:
                today += f", {_num(d['today_precip_probability_pct'])}% chance of rain"
            lines.append(today + ".")
        lines.append(f"Source: {_provider(d)}, observed {_local_time(d.get('observed_at'))} local time.")
        return "\n".join(lines)

    @staticmethod
    def _currency(d: dict) -> str:
        return (f"{_num(d['amount'])} {d['base']} = {d['converted']:,.2f} {d['target']}\n"
                f"Rate: 1 {d['base']} = {_num(d['rate'], 4)} {d['target']} "
                f"(European Central Bank reference rate for {d['rate_date']}, not a live market quote).\n"
                f"Source: {_provider(d)}.")

    @staticmethod
    def _news(d: dict) -> str:
        if not d["articles"]:
            return "I couldn't find any recent articles on that."
        head = f"Latest news on {d['topic']}:" if d.get("topic") else f"Top headlines ({d.get('country') or 'world'}):"
        lines = [f"{i}. {a['title']} — {a.get('source') or 'unknown source'}, {_local_time(a.get('published_at'))}"
                 for i, a in enumerate(d["articles"], 1)]
        return "\n".join([head, *lines, f"Source: {_provider(d)}. Article links are listed below."])

    # ------------------------------------------------ fixed templates

    def not_available(self, task_type: TaskType, catalog) -> str:
        return (f"{task_type.label.capitalize()} isn't available yet. Right now I can book "
                f"{' or '.join(catalog.booking_labels())}, and look up live weather, exchange rates and news.")

    def not_configured(self, task_type: TaskType) -> str:
        return f"{task_type.label.capitalize()} isn't set up on this server yet (its API key is missing)."

    def what_to_book(self, catalog) -> str:
        return f"What would you like to book? I can currently book {' or '.join(catalog.booking_labels())}."

    def options(self, task_type: TaskType, options: list[dict], sandbox: bool, prefix: str = "") -> str:
        lines = "\n".join(f"{i}. {task_type.format_option(o)}" for i, o in enumerate(options, 1))
        text = f"{prefix}Here's what's available:\n{lines}\n\nWhich one would you like? Reply with the number or name."
        return text + (f"\n\n{SANDBOX_NOTE}" if sandbox else "")

    def confirm_booking(self, summary: str) -> str:
        return f"Please confirm: shall I book {summary}? Reply \"yes\" to confirm or \"no\" to cancel."

    def booked(self, summary: str, data: dict) -> str:
        text = f"Done — confirmed by the provider. Confirmation ID: {data['confirmation_id']}. Booked {summary}."
        return text + (f"\n\n{SANDBOX_NOTE}" if data.get("sandbox") else "")

    BOOKING_NOT_CONFIRMED = ("The provider did not confirm the booking, so I can't say it went through. "
                             "Please don't rely on this reservation; you can try again.")
    NO_AVAILABILITY = "I couldn't find any availability for those details."
    NOT_FOUND = "I couldn't find that."
    PROVIDER_DOWN = "I couldn't reach the provider right now. Please try again shortly."
    LLM_DOWN = "Sorry, I'm having trouble understanding requests right now. Please try again in a moment."
    ANSWER_FAILED = "Sorry, I couldn't generate an answer right now. Please try again."
    CANCELLED = "Okay, I've cancelled that request. What else can I help with?"
    DECLINED = "Okay, I haven't booked anything. Anything else?"
    SAY_YES = "To make sure, please reply with just \"yes\" to confirm or \"no\" to cancel."
    NOT_AWAITING = "This task isn't waiting for confirmation."
