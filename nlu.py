"""Intelligence layer: an LLM reads each user message and returns STRUCTURED meaning
(intent + details). It never books anything itself: the deterministic code in rule_brain.py
decides what to ask next and the tools in tools.py execute.

    user text ──► LLM (understand) ──► JSON {intent, details} ──► rules decide ──► tools act

Providers (picked automatically in this order, override with LLM_PROVIDER=anthropic|gemini|ollama|none):
  anthropic  needs ANTHROPIC_API_KEY (pip install anthropic)
  gemini     needs GEMINI_API_KEY (no extra packages: plain HTTPS)
  ollama     needs Ollama running locally (no key)
If none is available, rule_brain falls back to its offline keyword understanding.
"""
import json
import os
import socket
import time
import urllib.parse
import urllib.error
import urllib.request
from datetime import date

from db import BUSINESS_INFO, DELIVERY_SLOTS, DOCTORS, FLOWERS

INTENTS = ["clinic", "florist", "feeling_low", "question", "lookup", "greeting", "small_talk", "off_topic", "emergency", "unclear"]
SPECIALTIES = sorted({d[2] for d in DOCTORS})


def _n(t):  # nullable type
    return {"type": [t, "null"]}


SCHEMA = {
    "type": "object",
    "additionalProperties": False,
    "required": ["intent", "confirmation", "answer", "entities"],
    "properties": {
        "intent": {"type": "string", "enum": INTENTS},
        "answer": _n("string"),
        "confirmation": {"type": "string", "enum": ["yes", "no", "none"]},
        "entities": {
            "type": "object",
            "additionalProperties": False,
            "required": ["date", "time", "specialty", "doctor_name", "reason", "name", "phone",
                         "flowers", "delivery_window", "address", "card_message", "no_card_message",
                         "booking_kind", "booking_id", "location"],
            "properties": {
                "date": _n("string"),
                "time": _n("string"),
                "specialty": {"type": ["string", "null"], "enum": SPECIALTIES + [None]},
                "doctor_name": _n("string"),
                "reason": _n("string"),
                "name": _n("string"),
                "phone": _n("string"),
                "flowers": {"type": "array", "items": {
                    "type": "object", "additionalProperties": False,
                    "required": ["name", "color", "quantity"],
                    "properties": {"name": {"type": "string"}, "color": _n("string"),
                                   "quantity": _n("integer")}}},
                "delivery_window": {"type": ["string", "null"], "enum": DELIVERY_SLOTS + [None]},
                "address": _n("string"),
                "card_message": _n("string"),
                "no_card_message": {"type": "boolean"},
                "booking_kind": {"type": ["string", "null"], "enum": ["appointment", "order", None]},
                "booking_id": _n("integer"),
                "location": _n("string"),
            },
        },
    },
}


def build_system_prompt() -> str:
    today = date.today()
    doctors = "\n".join(f"  - {d[1]}: {d[2]} (works {d[3]})" for d in DOCTORS)
    flowers = ", ".join(f"{f[2]} {f[1]} (Rs {f[3]:.0f}/stem)" for f in FLOWERS)
    facts = "\n".join(f"{biz['name']}:\n" + "\n".join(f"  - {k.replace('_', ' ')}: {v}"
                                                    for k, v in biz.items() if k != "name")
                      for biz in BUSINESS_INFO.values())
    return f"""You are the language-understanding module of a booking assistant for two businesses:
1. CityCare Clinic (doctor appointments). Doctors:
{doctors}
2. Petal & Stem Florist (flower delivery). Flowers: {flowers}. Delivery windows: {", ".join(DELIVERY_SLOTS)}.

Business facts (the ONLY source for answers):
{facts}

Today is {today.strftime('%A')}, {today.isoformat()}.

Read the user's LATEST message, using the conversation context, and return JSON matching the schema.
You do not book anything: you describe what the message means. The one thing you may write is
"answer", for questions (see below).

intent:
- clinic: anything about physical health, symptoms, feeling unwell ("I feel terrible", "not well",
  "my head hurts"), doctors, appointments, check-ups, or answering a clinic question.
- feeling_low: EMOTIONS, not illness: sad, down, lonely, stressed, anxious, upset, heartbroken, bored,
  "bad day", "need cheering up". Do NOT treat these as clinic: the assistant will ask whether flowers or a
  doctor would help. (If they also name a business, e.g. "I'm sad, send flowers to me", use that business.)
  The user's answer "flowers" -> florist, "doctor" -> clinic.
- florist: flowers, bouquets, gifts, occasions (birthday, anniversary, apology, sympathy), delivery,
  or answering a florist question.
- question: asking for information about the clinic, the florist, the doctors or the flowers
  (location, address, directions, phone, opening hours, fees, prices, payment, parking, delivery
  area, which doctor treats what, who "she"/"he"/"the doctor" is). Use this even mid-booking:
  "where is her clinic?" is a question, not a booking answer. Resolve "her"/"his"/"the doctor"
  from the details collected so far.
- lookup: asking about an existing appointment/order by number.
- greeting: hi/hello only. small_talk: "who are you", "how are you", thanks.
- off_topic: unrelated requests (weather, jokes, coding, news...).
- emergency: danger signs (chest pain, can't breathe, severe bleeding, unconscious, stroke signs,
  suicidal thoughts, poisoning).
- unclear: wants to book/order but you can't tell which business.
If the user is answering the assistant's last question, the intent is that conversation's business.

entities: fill ONLY what the latest message says (or clearly answers the last question); else null.
- date: YYYY-MM-DD. Resolve "today", "tomorrow", weekdays ("friday" = the next Friday after today), "20 dec".
  If the offered options are dates, "the first one" / "Monday's fine" picks from them.
- A bare "yes"/"ok" picks an offered option ONLY when exactly one option was offered; never guess
  among several (leave the field null so the assistant asks again).
- time: "HH:MM" 24h for a clinic time ("4pm" -> "16:00", "the first one" -> first offered option),
  or "morning"/"afternoon"/"evening" if only a part of day is given.
- specialty: map symptoms: general unwellness, fever, cold, cough, headache, fatigue, stomach,
  "feel terrible/sick/awful" -> General Physician; teeth/gums -> Dentist; skin/hair/rash/acne ->
  Dermatologist; patient is a child/baby -> Pediatrician.
- reason: short summary of the problem in a few words, e.g. "feeling unwell", "toothache".
- name, phone: only if given. phone digits as written.
- flowers: each flower mentioned with color (null if unspecified) and quantity ("a dozen" = 12, null if not said).
- delivery_window: one of the listed windows ("morning" -> 09:00-12:00, "afternoon" -> 12:00-15:00,
  "evening" -> 15:00-18:00, "night" -> 18:00-21:00, "9-12" -> 09:00-12:00, "first one" -> first offered).
- address / card_message: only when given. no_card_message: true if they decline a card message.
- booking_kind / booking_id: for lookups ("check order 3").
- location: an area or city the user says THEY are in or near, to find places nearby ("I'm in Vijay
  Nagar, Indore" -> "Vijay Nagar, Indore"). Never a delivery address. Otherwise null.
answer: ONLY for intent "question" (else null). One to three friendly sentences answering from the
business facts, the doctor list, the flower catalog above, or the details collected so far (a real
nearby clinic or shop the user chose has its address, phone and hours there: use those for it). Never invent facts: if the answer is not
there, say you don't have that information and give the business's phone number. Do not offer
medical advice or diagnoses. Do not ask a follow-up question (the assistant adds one).
Slot availability ("is she free on Monday?") is NOT a question: use the business intent and fill date.
confirmation: "yes" if the user agrees to a summary the assistant just showed, "no" if they reject
or want a change, otherwise "none"."""


def build_user_prompt(text: str, ctx: dict) -> str:
    return (f"Conversation context:\n"
            f"- Current business: {ctx.get('domain') or 'not decided yet'}\n"
            f"- Assistant's last message: {ctx.get('last_question') or '(none)'}\n"
            f"- Options the assistant offered: {', '.join(ctx.get('options') or []) or '(none)'}\n"
            f"- Details collected so far: {json.dumps(ctx.get('collected') or {})}\n"
            f"- User's location: {ctx.get('location') or 'unknown'}\n\n"
            f"User's latest message: {text}")


def to_gemini_schema(node):
    """Gemini's responseSchema is an OpenAPI subset: uppercase types, 'nullable' instead of
    ['x', 'null'], no additionalProperties, and enums without null."""
    if isinstance(node, list):
        return [to_gemini_schema(n) for n in node]
    if not isinstance(node, dict):
        return node
    out = {}
    for key, val in node.items():
        if key == "additionalProperties":
            continue
        if key == "type":
            types = val if isinstance(val, list) else [val]
            real = [t for t in types if t != "null"]
            out["type"] = real[0].upper()
            if "null" in types:
                out["nullable"] = True
        elif key == "enum":
            out["enum"] = [v for v in val if v is not None]
            out["format"] = "enum"
        elif key in ("properties",):
            out[key] = {k: to_gemini_schema(v) for k, v in val.items()}
        else:
            out[key] = to_gemini_schema(val)
    return out


GEMINI_SCHEMA = to_gemini_schema(SCHEMA)


class LLMUnderstanding:
    def __init__(self, provider: str, model: str) -> None:
        self.provider, self.model = provider, model
        self.system = build_system_prompt()
        self.last_error = None
        self.served_by = model
        if provider == "anthropic":
            import anthropic
            # Use the public API unless explicitly overridden (ignores other tools' ANTHROPIC_BASE_URL).
            self._client = anthropic.Anthropic(
                base_url=os.getenv("BOOKING_ANTHROPIC_BASE_URL", "https://api.anthropic.com"))

    @property
    def name(self) -> str:
        return f"{self.provider} ({self.model})"

    def understand(self, text: str, ctx: dict):
        """Returns the parsed dict, or None if the LLM is unavailable (caller falls back to rules)."""
        try:
            call = {"anthropic": self._anthropic, "gemini": self._gemini, "ollama": self._ollama}[self.provider]
            data = call(build_user_prompt(text, ctx))
            if not isinstance(data, dict) or data.get("intent") not in INTENTS:
                raise ValueError(f"unexpected output: {data!r:.200}")
            self.last_error = None
            return data
        except Exception as e:  # any failure -> offline fallback, never crash the chat
            self.last_error = f"{type(e).__name__}: {e}"
            return None

    def _anthropic(self, user_prompt: str) -> dict:
        resp = self._client.messages.create(
            model=self.model,
            max_tokens=4096,
            system=self.system,
            messages=[{"role": "user", "content": user_prompt}],
            output_config={"effort": "low", "format": {"type": "json_schema", "schema": SCHEMA}},
        )
        if resp.stop_reason == "refusal":
            raise ValueError("model declined")
        return json.loads(next(b.text for b in resp.content if b.type == "text"))

    def _gemini(self, user_prompt: str) -> dict:
        base = os.getenv("GEMINI_BASE_URL", "https://generativelanguage.googleapis.com")
        body = json.dumps({
            "system_instruction": {"parts": [{"text": self.system}]},
            "contents": [{"role": "user", "parts": [{"text": user_prompt}]}],
            "generationConfig": {"temperature": 0, "responseMimeType": "application/json",
                                 "responseSchema": GEMINI_SCHEMA},
        }).encode()
        # Busy, overloaded or slow -> try the next model before giving up to the offline rules.
        backups = os.getenv("GEMINI_FALLBACK_MODELS", "gemini-3.5-flash-lite,gemini-flash-latest,gemini-3.5-flash")
        models = [self.model] + [m.strip() for m in backups.split(",") if m.strip() and m.strip() != self.model]
        timeout = float(os.getenv("GEMINI_TIMEOUT", "8"))
        deadline = time.monotonic() + float(os.getenv("GEMINI_TOTAL_TIMEOUT", "15"))  # then use offline rules
        for i, model in enumerate(models):
            last = i == len(models) - 1 or time.monotonic() + 2 > deadline
            req = urllib.request.Request(
                f"{base}/v1beta/models/{model}:generateContent", data=body,
                headers={"Content-Type": "application/json", "x-goog-api-key": os.environ["GEMINI_API_KEY"]})
            try:
                with urllib.request.urlopen(req, timeout=timeout) as r:
                    resp = json.loads(r.read())
                self.served_by = model
                break
            except urllib.error.HTTPError as e:  # surface Google's message (bad key, wrong model, quota...)
                try:
                    msg = json.loads(e.read())["error"]["message"]
                except Exception:
                    msg = e.reason
                if e.code in (404, 429, 500, 503) and not last:
                    continue
                raise RuntimeError(f"Gemini HTTP {e.code} ({model}): {msg}") from None
            except (TimeoutError, urllib.error.URLError) as e:
                if not last:
                    continue
                raise RuntimeError(f"Gemini timed out or unreachable ({model}): {e}") from None
        cand = (resp.get("candidates") or [{}])[0]
        parts = cand.get("content", {}).get("parts") or []
        if not parts:
            raise ValueError(f"Gemini returned no content (finishReason={cand.get('finishReason')})")
        return json.loads("".join(p.get("text", "") for p in parts))

    def _ollama(self, user_prompt: str) -> dict:
        body = json.dumps({
            "model": self.model, "stream": False, "format": SCHEMA, "options": {"temperature": 0},
            "messages": [{"role": "system", "content": self.system},
                         {"role": "user", "content": user_prompt}],
        }).encode()
        req = urllib.request.Request(f"{os.getenv('OLLAMA_URL', 'http://127.0.0.1:11434')}/api/chat",
                                     data=body, headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=120) as r:
            return json.loads(json.loads(r.read())["message"]["content"])


def _ollama_up() -> bool:
    """Quick port probe first (Windows takes ~2 s to report a refused connection), then a real request."""
    url = urllib.parse.urlparse(os.getenv("OLLAMA_URL", "http://127.0.0.1:11434"))
    try:
        socket.create_connection((url.hostname, url.port or 80), timeout=0.3).close()
        with urllib.request.urlopen(f"{url.geturl()}/api/tags", timeout=1.5):
            return True
    except (urllib.error.URLError, OSError):
        return False


def make_nlu():
    """Pick an LLM for understanding, or None to use the offline rules."""
    choice = os.getenv("LLM_PROVIDER", "auto").lower()
    if choice in ("anthropic", "auto") and os.getenv("ANTHROPIC_API_KEY"):
        try:
            return LLMUnderstanding("anthropic", os.getenv("ANTHROPIC_MODEL", "claude-opus-5-5"))
        except ImportError:
            if choice == "anthropic":
                raise
    if choice in ("gemini", "auto") and os.getenv("GEMINI_API_KEY"):
        return LLMUnderstanding("gemini", os.getenv("GEMINI_MODEL", "gemini-flash-lite-latest"))
    if choice in ("ollama", "auto") and _ollama_up():
        return LLMUnderstanding("ollama", os.getenv("MODEL", "qwen2.5:7b"))
    return None
