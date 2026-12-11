"""Offline stand-in for the Claude client: run the agent with no API key and no network.

`MockClaudeClient` provides the one method the agent calls,
`client.beta.messages.create(**kwargs)`, and returns responses shaped like the
real SDK's (content blocks, stop_reason, usage). A short keyword script takes
the model's place: it reads the patient's message and calls the REAL clinic tools.
The database, booking rules, yes/no confirmations and audit log therefore behave
as in live mode. Only the language understanding is simplified.

Enable it with `python main.py --mock`, or set AGENT_MOCK=true in .env.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from itertools import count
from types import SimpleNamespace
from typing import Any

from .safety import is_emergency

MAX_SHOWN_SLOTS = 8

ASK_IDENTITY = (
    "To continue, I need to confirm who you are. Please send your phone number and date of birth "
    "(YYYY-MM-DD).\nNew patient? Send: new, Full Name, phone number, date of birth."
)
HELP = (
    "I'm running in mock mode, so I understand simple requests. Try:\n"
    '- "Skin doctor tomorrow afternoon" or "Dr. Rao next week"\n'
    '- "Show my appointments"\n'
    '- "Cancel 3" or "Reschedule 3 to 2027-01-12 10:30"\n'
    '- "Which doctors do you have?" or "Where is the clinic?"\n'
    '- "Please ask staff to call me back"'
)

_MONTHS = {m: i for i, m in enumerate(
    ("jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"), start=1)}
_MONTH_RX = r"(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?"
_WEEKDAYS = ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")
_WEEKDAY_RE = re.compile(r"\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|tues|wed|thu|"
                         r"thur|thurs|fri)\b")

_DATETIME_RE = re.compile(r"\b(\d{4}-\d{2}-\d{2})[ T](\d{1,2}):(\d{2})\b")
_DATE_PATTERNS: list[tuple[re.Pattern[str], Any]] = [
    (_DATETIME_RE, lambda m: date.fromisoformat(m.group(1))),
    (re.compile(r"\b(\d{4})-(\d{1,2})-(\d{1,2})\b"), lambda m: date(int(m[1]), int(m[2]), int(m[3]))),
    (re.compile(r"\b(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})\b"), lambda m: date(int(m[3]), int(m[2]), int(m[1]))),
    (re.compile(rf"\b(\d{{1,2}})(?:st|nd|rd|th)?\s+{_MONTH_RX},?\s+(\d{{4}})\b", re.I),
     lambda m: date(int(m[3]), _MONTHS[m[2].lower()], int(m[1]))),
    (re.compile(rf"\b{_MONTH_RX}\s+(\d{{1,2}})(?:st|nd|rd|th)?,?\s+(\d{{4}})\b", re.I),
     lambda m: date(int(m[3]), _MONTHS[m[1].lower()], int(m[2]))),
]
_PHONE_RE = re.compile(r"\+?\d[\d\s\-().]{6,20}\d")
_EMAIL_RE = re.compile(r"[^@\s,;]+@[^@\s,;]+\.[A-Za-z]{2,}")
_APPT_ID_RE = re.compile(r"(?:#|\bid\b|\bappointment\b|\bcancel\b|\breschedule\b|\bmove\b|\bno\.?)\s*#?\s*(\d{1,6})\b",
                         re.I)
_REASON_RE = re.compile(r"\breason\s*(?:is|:|-)\s*(.{3,300})", re.I)
_TODAY_RE = re.compile(r"Today's date is (\d{4}-\d{2}-\d{2})")

# Checked in order, so "child with a fever" routes to Pediatrics. Names match the seeded doctors.
_SPECIALTY_WORDS = {
    "Pediatrics": ("child", "children", "kid", "kids", "son", "daughter", "baby", "infant", "pediatric",
                   "paediatric", "pediatrics"),
    "Cardiology": ("heart", "cardio", "cardiology", "cardiologist", "blood pressure", "palpitation"),
    "Dermatology": ("skin", "derma", "dermatology", "dermatologist", "rash", "acne", "eczema", "itch", "itchy"),
    "Orthopedics": ("bone", "bones", "ortho", "orthopedic", "orthopedics", "joint", "knee", "back pain",
                    "fracture", "sprain", "shoulder"),
    "General Medicine": ("general", "fever", "cold", "cough", "gp", "physician", "check-up", "checkup", "flu"),
}
_SPECIALTY_RES = {s: re.compile(r"\b(" + "|".join(map(re.escape, w)) + r")\b") for s, w in _SPECIALTY_WORDS.items()}

_NAME_STOP = {
    "i", "i'm", "im", "hi", "hello", "hey", "new", "dr", "my", "name", "is", "born", "dob", "phone", "mobile",
    "email", "yes", "no", "please", "book", "register", "patient", "here", "this", "the", "thanks", "ok",
    "okay", "and", "date", "birth", "number", *_MONTHS, *(m for m in (
        "january", "february", "march", "april", "june", "july", "august", "september", "october", "november",
        "december")), *_WEEKDAYS,
}


# --------------------------------------------------------------------------- parsing helpers

def _extract_dates(text: str) -> tuple[list[date], str]:
    """Return (dates in order of appearance, text with those dates blanked out)."""
    hits: list[tuple[int, date]] = []
    for rx, to_date in _DATE_PATTERNS:
        def blank(m: re.Match[str]) -> str:
            try:
                hits.append((m.start(), to_date(m)))
            except ValueError:  # e.g. 2027-02-30
                return m.group(0)
            return " " * len(m.group(0))
        text = rx.sub(blank, text)
    return [d for _, d in sorted(hits, key=lambda h: h[0])], text


def _find_phone(text: str) -> str | None:
    for m in _PHONE_RE.finditer(text):
        if 8 <= len(re.sub(r"\D", "", m.group(0))) <= 15:
            return m.group(0).strip()
    return None


def _extract_name(text: str) -> str | None:
    m = re.search(r"\bname(?:\s+is|\s*:)\s*([A-Za-z][A-Za-z .'\-]{1,99}?)\s*(?:,|;|$|\+?\d)", text, re.I)
    if m:
        return m.group(1).strip()
    run: list[str] = []
    for tok in re.findall(r"[A-Za-z][A-Za-z'\-]*|[^A-Za-z\s]", text):
        if tok[0].isupper() and len(tok) > 1 and tok.lower() not in _NAME_STOP:
            run.append(tok)
            continue
        if len(run) >= 2:
            break
        run = []
    return " ".join(run[:4]) if len(run) >= 2 else None


def _appointment_id(text_without_dates: str) -> int | None:
    m = _APPT_ID_RE.search(text_without_dates)
    return int(m.group(1)) if m else None


def _specialty(low: str) -> str | None:
    return next((s for s, rx in _SPECIALTY_RES.items() if rx.search(low)), None)


def _search_range(low: str, dates: list[date], today: date) -> dict[str, str]:
    """Turn 'tomorrow', 'next week', 'friday' or explicit dates into find_available_slots arguments."""
    if dates:
        start = dates[0]
        end = dates[1] if len(dates) > 1 and dates[1] >= start else start
    elif "day after tomorrow" in low:
        start = end = today + timedelta(days=2)
    elif "tomorrow" in low:
        start = end = today + timedelta(days=1)
    elif "today" in low:
        start = end = today
    elif "next week" in low:
        start = today + timedelta(days=7 - today.weekday())
        end = start + timedelta(days=6)
    elif "this week" in low:
        start, end = today, today + timedelta(days=6 - today.weekday())
    elif m := _WEEKDAY_RE.search(low):
        idx = next(i for i, d in enumerate(_WEEKDAYS) if d.startswith(m.group(1)[:3]))
        delta = (idx - today.weekday()) % 7 or (7 if "next" in low else 0)
        start = end = today + timedelta(days=delta)
    else:
        return {}
    return {"date_from": start.isoformat(), "date_to": end.isoformat()}


def _time_window(low: str) -> tuple[int, int] | None:
    if "morning" in low:
        return (0, 12)
    if "afternoon" in low:
        return (12, 17)
    if "evening" in low:
        return (17, 24)
    return None


def _when(start_time: str) -> str:
    dt = datetime.strptime(start_time, "%Y-%m-%d %H:%M")
    return f"{dt:%A}, {dt.day} {dt:%B %Y} at {dt:%H:%M}"


def _today_from_system(system: Any) -> date | None:
    blocks = system if isinstance(system, list) else [{"text": system or ""}]
    for b in blocks:
        m = _TODAY_RE.search(b.get("text", "") if isinstance(b, dict) else str(b))
        if m:
            return date.fromisoformat(m.group(1))
    return None


def _response(content: list[Any], stop_reason: str) -> SimpleNamespace:
    return SimpleNamespace(
        content=content, stop_reason=stop_reason, _request_id=None,
        usage=SimpleNamespace(input_tokens=0, output_tokens=0, cache_read_input_tokens=0),
    )


# --------------------------------------------------------------------------- mock client

@dataclass
class _State:
    identified: bool = False
    slots: list[dict[str, Any]] = field(default_factory=list)  # options last shown, numbered from 1
    chosen: dict[str, Any] | None = None
    reason: str | None = None
    identity: dict[str, Any] = field(default_factory=dict)      # details collected so far
    pending: tuple[str, dict[str, Any]] | None = None           # action waiting for identification
    search: dict[str, str] = field(default_factory=dict)
    window: tuple[int, int] | None = None
    doctor_lookup: str | None = None
    list_hint: str | None = None
    calls: dict[str, str] = field(default_factory=dict)          # tool_use id -> tool name

    def clear_booking(self) -> None:
        self.slots, self.chosen, self.reason = [], None, None


class MockClaudeClient:
    """Scripted replacement for anthropic.Anthropic(). Use one instance per conversation."""

    def __init__(self) -> None:
        self.state = _State()
        self._ids = count(1)
        self._today = date.today()
        self.beta = SimpleNamespace(messages=SimpleNamespace(create=self._create))

    # ------------------------------------------------------------------ entry point
    def _create(self, **kwargs: Any) -> SimpleNamespace:
        self._today = _today_from_system(kwargs.get("system")) or date.today()
        content = kwargs["messages"][-1].get("content")
        if isinstance(content, list) and content and all(
                isinstance(b, dict) and b.get("type") == "tool_result" for b in content):
            return self._on_tool_result(content[0])  # the script issues one tool call at a time
        return self._on_user(content if isinstance(content, str) else "")

    def _say(self, text: str) -> SimpleNamespace:
        return _response([SimpleNamespace(type="text", text=text)], "end_turn")

    def _call(self, name: str, tool_input: dict[str, Any]) -> SimpleNamespace:
        tool_id = f"toolu_mock_{next(self._ids)}"
        self.state.calls[tool_id] = name
        return _response([SimpleNamespace(type="tool_use", id=tool_id, name=name, input=tool_input)], "tool_use")

    def _as_patient(self, name: str, tool_input: dict[str, Any]) -> SimpleNamespace:
        if self.state.identified:
            return self._call(name, tool_input)
        self.state.pending = (name, tool_input)
        return self._say(ASK_IDENTITY)

    # ------------------------------------------------------------------ patient messages
    def _on_user(self, text: str) -> SimpleNamespace:
        st, low = self.state, text.lower().strip()
        dates, no_dates = _extract_dates(text)

        if is_emergency(text):
            st.clear_booking()
            return self._say("Please follow the emergency advice above right away. "
                             "When you're safe, I can help you book a follow-up visit.")
        if re.fullmatch(r"(hi|hello|hey|namaste|good (morning|afternoon|evening))\b[\s!.,a-z]{0,10}", low):
            return self._say("Hello! I can help you book, view, reschedule or cancel an appointment. "
                             "What do you need?")
        awaiting_reason = bool(st.chosen and st.identified and not st.reason)
        if not awaiting_reason and re.fullmatch(r"(thanks|thank you|ok|okay|great|cool|fine)[\s!.]*", low):
            return self._say("You're welcome! Is there anything else I can help with?")

        if re.search(r"\b(human|real person|staff|receptionist|call me|callback|call back)\b", low):
            tool_input = {"summary": f"Patient asked for a staff callback: {text[:200]}"}
            if phone := _find_phone(no_dates):
                tool_input["callback_phone"] = phone
            return self._call("request_human_callback", tool_input)

        if re.search(r"\bcancel", low):
            if (appt := _appointment_id(no_dates)) is not None:
                return self._as_patient("cancel_appointment", {"appointment_id": appt})
            st.list_hint = "To cancel one, reply: cancel <appointment ID>."
            return self._as_patient("list_my_appointments", {})

        if re.search(r"\b(reschedul\w*|move|shift|postpone)\b", low):
            appt, new_time = _appointment_id(no_dates), _DATETIME_RE.search(text)
            if appt is not None and new_time:
                hh_mm = f"{int(new_time.group(2)):02d}:{new_time.group(3)}"
                return self._as_patient("reschedule_appointment",
                                        {"appointment_id": appt, "new_start_time": f"{new_time.group(1)} {hh_mm}"})
            st.list_hint = ("To move one, reply like: reschedule <ID> to YYYY-MM-DD HH:MM "
                            "(same doctor, within their working hours).")
            return self._as_patient("list_my_appointments", {})

        if re.search(r"\bmy\s+(upcoming\s+)?(appointments?|bookings?)\b|\b(upcoming|existing)\s+appointments\b"
                     r"|\b(show|list|view)\s+(my\s+)?appointments\b|\bhave\s+any\s+appointments\b", low):
            return self._as_patient("list_my_appointments", {})

        if st.slots and (pick := self._pick_slot(low, text)):
            st.chosen = pick
            if m := _REASON_RE.search(text):
                st.reason = m.group(1).strip()
            return self._continue_booking(f"Good choice: {pick['doctor_name']}, {_when(pick['start_time'])}.")
        if st.slots and re.fullmatch(r"(?:option|slot|number|#)?\s*\d{1,2}[.)!]?", low):
            return self._say(f"Please choose an option number from 1 to {len(st.slots)}.")

        if (reply := self._identity(text, low, dates, no_dates)) is not None:
            return reply

        if awaiting_reason:
            m = _REASON_RE.search(text)
            st.reason = (m.group(1) if m else text).strip()[:300]
            return self._book()

        if re.search(r"\bdoctors\b|\bspecialt", low) and not re.search(
                r"\b(book|available|availability|slots?|appointment|tomorrow|today|week)\b", low):
            spec = _specialty(low)
            return self._call("list_doctors", {"specialty": spec} if spec else {})

        if re.search(r"\b(address|where|located|location|directions|timings?|opening hours|rules|policy)\b"
                     r"|\bclinic (phone|number|hours|info)", low):
            return self._call("get_clinic_info", {})

        spec, doctor = _specialty(low), re.search(r"\bdr\.?\s+([a-z]{2,})", low)
        if doctor or spec or dates or _WEEKDAY_RE.search(low) or re.search(
                r"\b(book|appointment|appt|available|availability|slots?|openings?|see a|consult|visit|doctor"
                r"|tomorrow|today|next week|this week|morning|afternoon|evening)\b", low):
            st.clear_booking()
            st.search, st.window = _search_range(low, dates, self._today), _time_window(low)
            if m := _REASON_RE.search(text):
                st.reason = m.group(1).strip()
            if doctor:
                st.doctor_lookup = doctor.group(1)
                return self._call("list_doctors", {})
            return self._call("find_available_slots", {**st.search, **({"specialty": spec} if spec else {})})

        if st.chosen and not st.identified:
            return self._say(ASK_IDENTITY)
        return self._say(HELP)

    def _pick_slot(self, low: str, text: str) -> dict[str, Any] | None:
        slots = self.state.slots
        m = re.fullmatch(r"(?:option|slot|number|no\.?|#)?\s*(\d{1,2})[.)!]?(?:\s+please)?", low)
        if m and 1 <= int(m.group(1)) <= len(slots):
            return slots[int(m.group(1)) - 1]
        ordinals = ("first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth")
        if m := re.fullmatch(rf"(?:the\s+)?({'|'.join(ordinals)}|earliest)(?:\s+(?:one|option|slot))?[\s.!]*", low):
            idx = 0 if m.group(1) == "earliest" else ordinals.index(m.group(1))
            return slots[idx] if idx < len(slots) else None
        times = {f"{int(h):02d}:{mm}" for h, mm in re.findall(r"\b(\d{1,2}):(\d{2})\b", text)}
        if len(times) == 1:
            t = times.pop()
            candidates = [s for s in slots if s["start_time"].endswith(t)]
            if day := _WEEKDAY_RE.search(low):
                candidates = [s for s in candidates if s["weekday"].lower().startswith(day.group(1)[:3])]
            if len(candidates) == 1:
                return candidates[0]
        return None

    def _identity(self, text: str, low: str, dates: list[date], no_dates: str) -> SimpleNamespace | None:
        """Collect phone, date of birth and (for new patients) name, then verify or register."""
        st, idn = self.state, self.state.identity
        is_new = bool(re.search(r"\b(new|register|first time|first visit)\b", low))
        email = _EMAIL_RE.search(no_dates)
        rest = _EMAIL_RE.sub(" ", no_dates)
        phone = _find_phone(rest)
        name = _extract_name(_PHONE_RE.sub(" ", rest))
        if not (phone or (idn and (dates or name)) or (is_new and (name or re.search(r"\bpatient\b|i'?m new", low)))):
            return None

        if is_new:
            idn["new"] = True
        if phone:
            idn["phone"] = phone
        if dates:
            idn["dob"] = dates[0].isoformat()
        if name and (idn.get("new") or "name" in low):
            idn["name"] = name
        if email:
            idn["email"] = email.group(0)

        needed = ["name", "phone", "dob"] if idn.get("new") else ["phone", "dob"]
        missing = [k for k in needed if k not in idn]
        if missing:
            labels = {"name": "full name", "phone": "phone number", "dob": "date of birth (YYYY-MM-DD)"}
            return self._say("Thanks. Please also send your " + " and ".join(labels[k] for k in missing) + ".")

        st.identity = {}
        if idn.get("new"):
            tool_input = {"full_name": idn["name"], "phone": idn["phone"], "date_of_birth": idn["dob"]}
            if "email" in idn:
                tool_input["email"] = idn["email"]
            return self._call("register_patient", tool_input)
        return self._call("verify_patient", {"phone": idn["phone"], "date_of_birth": idn["dob"]})

    def _continue_booking(self, prefix: str) -> SimpleNamespace:
        st = self.state
        if not st.identified:
            return self._say(f"{prefix}\n{ASK_IDENTITY}")
        if not st.reason:
            return self._say(f"{prefix} In a few words, what is the reason for the visit?")
        return self._book()

    def _book(self) -> SimpleNamespace:
        st = self.state
        assert st.chosen is not None and st.reason is not None
        return self._call("book_appointment", {"doctor_id": st.chosen["doctor_id"],
                                               "start_time": st.chosen["start_time"], "reason": st.reason})

    # ------------------------------------------------------------------ tool results
    def _on_tool_result(self, block: dict[str, Any]) -> SimpleNamespace:
        name = self.state.calls.pop(block.get("tool_use_id", ""), "")
        try:
            data = json.loads(block.get("content") or "{}")
        except (TypeError, ValueError):
            data = {}
        if block.get("is_error"):
            return self._on_tool_error(name, data.get("error", "Something went wrong."))
        if data.get("status") == "not_confirmed":
            what = {"register_patient": "Nothing was saved. Send your details again to correct them.",
                    "book_appointment": "The appointment was not booked. Pick another option, or ask for "
                                        "different dates."}.get(name, "Nothing was changed.")
            return self._say(f"No problem. {what}")
        handler = getattr(self, f"_after_{name}", None)
        return handler(data) if handler else self._say("Done. Anything else?")

    def _on_tool_error(self, name: str, error: str) -> SimpleNamespace:
        st = self.state
        if name == "verify_patient":
            if "too many" in error.lower():  # locked: registering again is not the way forward
                return self._say(f"Sorry, {error[0].lower()}{error[1:]}")
            return self._say(f"Sorry, {error[0].lower()}{error[1:]}\nNew here? Send: new, Full Name, phone "
                             "number, date of birth.")
        if name == "book_appointment":
            if "reason" in error.lower():
                st.reason = None
                return self._say(f"Sorry, {error} Please describe the reason again.")
            st.chosen = None
            return self._say(f"Sorry, {error} Please pick another option from the list, or ask for other dates.")
        return self._say(f"Sorry, {error}")

    def _after_get_clinic_info(self, d: dict[str, Any]) -> SimpleNamespace:
        rules = d.get("booking_rules", {})
        return self._say(
            f"{d['name']}\nAddress: {d['address']}\nPhone: {d['phone']}\nEmergency: {d['emergency_number']}\n"
            f"Specialties: {', '.join(d.get('specialties', []))}\n"
            f"Appointments are {d['appointment_length_minutes']} minutes and can be booked from "
            f"{rules.get('minimum_notice_minutes')} minutes up to {rules.get('book_up_to_days_ahead')} days ahead.")

    def _after_list_doctors(self, d: dict[str, Any]) -> SimpleNamespace:
        st, docs = self.state, d.get("doctors", [])
        if st.doctor_lookup:
            key, st.doctor_lookup = st.doctor_lookup, None
            matches = [x for x in docs if key in x["name"].lower()]
            if len(matches) == 1:
                return self._call("find_available_slots", {"doctor_id": matches[0]["doctor_id"], **st.search})
            names = ", ".join(x["name"] for x in (matches or docs))
            return self._say(f"Which doctor did you mean? Our doctors are: {names}.")
        lines = "\n".join(f"- {x['name']} ({x['specialty']}): {', '.join(x['hours'])}" for x in docs)
        return self._say(f"Our doctors:\n{lines}\n\nTell me who you'd like to see, or the specialty, and when.")

    def _after_find_available_slots(self, d: dict[str, Any]) -> SimpleNamespace:
        st, slots, note = self.state, d.get("slots", []), ""
        if st.window:
            lo, hi = st.window
            fitting = [s for s in slots if lo <= int(s["start_time"][11:13]) < hi]
            if fitting:
                slots = fitting
            elif slots:
                note = ("The earliest openings in that range are at other times of day; name a doctor or "
                        "specialty to narrow the search.\n")
        st.slots, st.chosen = slots[:MAX_SHOWN_SLOTS], None
        if not st.slots:
            return self._say(f"Sorry, there are no openings between {d.get('searched_from')} and "
                             f"{d.get('searched_to')}. Would you like me to check other dates?")
        lines = "\n".join(f"{i}. {_when(s['start_time'])}, {s['doctor_name']} ({s['specialty']})"
                          for i, s in enumerate(st.slots, start=1))
        return self._say(f"{note}Here are the available times:\n{lines}\n\nReply with the option number.")

    def _after_verify_patient(self, d: dict[str, Any]) -> SimpleNamespace:
        self.state.identified = True
        return self._after_identity(f"Thanks, {d.get('first_name')}, you're verified.")

    def _after_register_patient(self, d: dict[str, Any]) -> SimpleNamespace:
        self.state.identified = True
        return self._after_identity(f"Welcome, {d.get('first_name')}! You're registered.")

    def _after_identity(self, prefix: str) -> SimpleNamespace:
        st = self.state
        if st.chosen:
            return self._continue_booking(prefix)
        if st.pending:
            (name, tool_input), st.pending = st.pending, None
            return self._call(name, tool_input)
        return self._say(f"{prefix} Would you like to book, view, reschedule or cancel an appointment?")

    def _after_book_appointment(self, d: dict[str, Any]) -> SimpleNamespace:
        self.state.clear_booking()
        return self._say(
            f"You're booked! Appointment #{d['appointment_id']}: {d['doctor_name']} ({d['specialty']}), "
            f"{_when(d['start_time'])}.\nAddress: {d.get('clinic_address')}")

    def _after_list_my_appointments(self, d: dict[str, Any]) -> SimpleNamespace:
        st, appts = self.state, d.get("appointments", [])
        hint, st.list_hint = st.list_hint, None
        if not appts:
            return self._say("You have no upcoming appointments. Would you like to book one?")
        lines = "\n".join(f"#{a['appointment_id']}: {_when(a['start_time'])}, {a['doctor_name']} ({a['specialty']})"
                          for a in appts)
        return self._say(f"Your upcoming appointments:\n{lines}" + (f"\n\n{hint}" if hint else ""))

    def _after_cancel_appointment(self, d: dict[str, Any]) -> SimpleNamespace:
        return self._say(f"Appointment #{d['appointment_id']} has been cancelled.")

    def _after_reschedule_appointment(self, d: dict[str, Any]) -> SimpleNamespace:
        return self._say(f"Done! Appointment #{d['appointment_id']} with {d['doctor_name']} is now on "
                         f"{_when(d['new_start_time'])}.")

    def _after_request_human_callback(self, d: dict[str, Any]) -> SimpleNamespace:
        return self._say(f"I've asked our staff to call you back (request #{d['request_id']}). {d.get('message', '')}")
