import json
import logging
import os
import re
import sqlite3
import threading
import uuid

from database import AppointmentDatabase
from intent_classifier import IntentClassifier
from validation import REQUIRED_FIELDS, ValidationError, format_summary, validate_field


logger = logging.getLogger(__name__)
_ISO_DATE = re.compile(r"\b\d{4}-\d{2}-\d{2}\b")
_PHONE = re.compile(r"(?<!\w)(?:\+?\d[\d\s().-]{5,}\d)(?!\w)")
_TIME = re.compile(r"\b(?:[01]?\d|2[0-3])(?::[0-5]\d)?\s*(?:am|pm)\b|\b(?:[01]?\d|2[0-3]):[0-5]\d\b", re.I)
_YES = re.compile(
    r"^(?:yes|yeah|yep|sure|confirm|confirmed)(?:[,. ]+(?:please|i confirm))?[.! ]*$|^i confirm[.! ]*$",
    re.I,
)
_NO = re.compile(
    r"^(?:no|nope|not now|do not book|don't book|cancel|no[,. ]+thanks)[.! ]*$",
    re.I,
)
_MEDICAL_ADVICE = re.compile(
    r"\b(?:diagnos(?:e|is)|treatment|medicine|symptom|medical advice|health advice)\b",
    re.I,
)

_LABEL_PATTERNS = {
    "patient_name": r"(?:my name is|name\s*[:=])\s*([A-Za-z][A-Za-z .'-]{0,118})",
    "phone": r"(?:phone(?: number)?|mobile|contact)\s*[:=]?\s*([+()\d][+()\d .-]{5,}\d)",
    "location": r"\b(?:city|location|in)\b\s*(?:(?:is|to)\s+)?[:=]?\s*([A-Za-z][A-Za-z .'-]{1,60})",
    "specialty": r"\b(?:specialty|speciality|doctor|looking for)\b\s*(?:(?:is|to)\s+)?[:=]?\s*([A-Za-z][A-Za-z .'-]{1,60})",
    "appointment_date": r"\b(?:date|appointment date)\b\s*(?:(?:is|to)\s+)?[:=]?\s*(\d{4}-\d{2}-\d{2})",
    "preferred_time": r"\b(?:time|preferred time)\b\s*(?:(?:is|to)\s+)?[:=]?\s*((?:[01]?\d|2[0-3])(?::[0-5]\d)?\s*(?:am|pm)?|(?:[01]?\d|2[0-3]):[0-5]\d)",
}


def _extract_locally(message):
    text = str(message)
    lowered = text.casefold()
    extracted = {}

    for field, pattern in _LABEL_PATTERNS.items():
        match = re.search(pattern, text, re.I)
        if match:
            extracted[field] = match.group(1).strip(" ,.;")

    if "patient_name" not in extracted:
        match = re.search(
            r"\b(?:my name is|i am|i'm)\s+([A-Za-z][A-Za-z'-]*(?:\s+[A-Za-z][A-Za-z'-]*){0,3})",
            text,
            re.I,
        )
        if match:
            extracted["patient_name"] = match.group(1).strip()

    phone_match = _PHONE.search(_ISO_DATE.sub(" ", text))
    if phone_match and "phone" not in extracted:
        candidate = phone_match.group(0).strip()
        if len(re.sub(r"\D", "", candidate)) >= 7:
            extracted["phone"] = candidate

    date_match = _ISO_DATE.search(text)
    if date_match:
        extracted["appointment_date"] = date_match.group(0)

    time_match = _TIME.search(text)
    if time_match:
        extracted["preferred_time"] = time_match.group(0).strip()

    specialties = (
        "cardiology",
        "dermatology",
        "neurology",
        "pediatrics",
        "orthopedics",
        "oncology",
        "dentistry",
        "gynecology",
        "ophthalmology",
        "psychiatry",
        "general practice",
        "general physician",
    )
    if "specialty" not in extracted:
        for specialty in specialties:
            if specialty in lowered:
                extracted["specialty"] = specialty.title()
                break

    if "location" not in extracted:
        match = re.search(
            r"\b(?:in|near|at)\s+([A-Za-z][A-Za-z .'-]{1,40}?)(?=\s+(?:for|on|at|around|with|and|my name|phone|date|time)\b|[,.;]|$)",
            text,
            re.I,
        )
        if match and match.group(1).casefold() not in specialties:
            extracted["location"] = match.group(1).strip()

    return {key: value for key, value in extracted.items() if key in REQUIRED_FIELDS}


def _extract_with_gemini(message):
    api_key = os.getenv("GEMINI_API_KEY")
    if not api_key:
        return {}, False
    try:
        from google import genai
        from google.genai import types

        client = genai.Client(api_key=api_key)
        response = client.models.generate_content(
            model=os.getenv("GEMINI_MODEL", "gemini-2.0-flash"),
            contents=(
                "Extract only explicitly stated appointment details from the message. "
                "Return a JSON object with any of these keys: patient_name, phone, "
                "location, specialty, appointment_date, preferred_time. Use null or "
                "omit unknown fields. Do not infer consent or claim an appointment "
                "was booked. Convert dates to YYYY-MM-DD only when unambiguous. "
                "Message: " + json.dumps(str(message))
            ),
            config=types.GenerateContentConfig(response_mime_type="application/json"),
        )
        data = json.loads(response.text or "{}")
        if not isinstance(data, dict):
            return {}, False
        return {
            key: str(value).strip()
            for key, value in data.items()
            if key in REQUIRED_FIELDS and isinstance(value, (str, int, float))
        }, False
    except Exception:
        logger.warning("Gemini extraction failed; using local extraction.")
        return {}, True


def extract_patient_fields(message):
    fields = _extract_locally(message)
    gemini_fields, failed = _extract_with_gemini(message)
    fields.update(gemini_fields)
    return fields, failed


class ConversationAgent:
    def __init__(self, database=None):
        self.database = database or AppointmentDatabase(
            os.getenv("DATABASE_PATH", "appointments.db")
        )
        self.classifier = IntentClassifier()
        self.conversations = {}
        self.lock = threading.RLock()

    def start(self):
        conversation_id = str(uuid.uuid4())
        with self.lock:
            self.conversations[conversation_id] = {
                "fields": {},
                "stage": "collecting",
                "appointment_id": None,
                "pending_field": "patient_name",
            }
        return {
            "conversation_id": conversation_id,
            "message": "Hello! I can help you book a doctor appointment. "
            + REQUIRED_FIELDS["patient_name"],
            "stage": "collecting",
            "summary": None,
        }

    def _get_state(self, conversation_id):
        state = self.conversations.get(conversation_id)
        if state is None:
            raise KeyError("Conversation not found.")
        return state

    @staticmethod
    def _response(message, state, summary=None, appointment_id=None):
        return {
            "message": message,
            "stage": state["stage"],
            "summary": summary,
            "appointment_id": appointment_id or state.get("appointment_id"),
        }

    def _ready(self, state, prefix=""):
        fields = state["fields"]
        missing = [field for field in REQUIRED_FIELDS if not fields.get(field)]
        if missing:
            state["stage"] = "collecting"
            state["pending_field"] = missing[0]
            return self._response(
                prefix + REQUIRED_FIELDS[missing[0]], state
            )

        state["pending_field"] = None
        if not self.database.is_available(fields):
            fields["preferred_time"] = ""
            state["stage"] = "collecting"
            state["pending_field"] = "preferred_time"
            return self._response(
                prefix
                + "That appointment slot is unavailable. "
                + REQUIRED_FIELDS["preferred_time"],
                state,
            )

        state["stage"] = "confirmation"
        summary = format_summary(fields)
        lines = [f"{label}: {value}" for label, value in summary.items()]
        message = prefix + "Here is your appointment summary:\n"
        message += "\n".join(lines)
        message += "\nWould you like to confirm this appointment?"
        return self._response(message, state, summary=summary)

    def _apply_extracted_fields(self, state, extracted):
        errors = []
        changed = False
        for field, value in extracted.items():
            try:
                normalized = validate_field(field, value)
            except ValidationError as exc:
                state["fields"].pop(field, None)
                state["pending_field"] = field
                errors.append(str(exc))
                changed = True
                continue
            state["fields"][field] = normalized
            changed = True
        return errors, changed

    def process(self, conversation_id, message):
        message = str(message).strip()
        if not message:
            raise ValueError("Please enter a message.")

        with self.lock:
            state = self._get_state(conversation_id)
            intent = self.classifier.classify(message)

            if state["stage"] == "booked":
                if intent == "cancel_appointment":
                    if self.database.cancel_appointment(state["appointment_id"]):
                        state["stage"] = "cancelled"
                        return self._response("Your appointment has been cancelled.", state)
                    return self._response("This appointment is no longer active.", state)
                if intent == "check_appointment":
                    appointment = self.database.get_appointment(state["appointment_id"])
                    return self._response(
                        "Appointment status: " + appointment["status"] + ".",
                        state,
                        summary=format_summary(appointment),
                    )
                return self._response(
                    "This appointment is already confirmed. You can ask me to check "
                    "its details or cancel it.",
                    state,
                )

            if state["stage"] in ("cancelled", "declined"):
                return self._response(
                    "This booking draft has been closed. Start a new conversation "
                    "to make another appointment.",
                    state,
                )

            if state["stage"] == "confirmation" and _NO.fullmatch(message):
                state["fields"] = {}
                state["stage"] = "declined"
                return self._response("Understood. No appointment was booked.", state)

            if intent == "cancel_appointment" or _NO.fullmatch(message):
                state["fields"] = {}
                state["stage"] = "cancelled"
                return self._response("No appointment was booked; this request is cancelled.", state)

            if (
                state["stage"] == "collecting"
                and intent == "check_appointment"
                and not _extract_locally(message)
            ):
                pending = state.get("pending_field")
                return self._response(
                    "There is no appointment booked in this conversation yet. "
                    + (REQUIRED_FIELDS[pending] if pending else ""),
                    state,
                )

            if (
                state["stage"] == "collecting"
                and intent == "general_medical_inquiry"
                and _MEDICAL_ADVICE.search(message)
            ):
                pending = state.get("pending_field")
                return self._response(
                    "I can help with scheduling, but I can't provide medical diagnosis "
                    "or treatment advice. "
                    + (REQUIRED_FIELDS[pending] if pending else ""),
                    state,
                )

            if state["stage"] == "confirmation":
                if _YES.fullmatch(message):
                    return self.confirm(conversation_id)
                if intent == "change_appointment":
                    state["stage"] = "editing"
                    extracted, failed = extract_patient_fields(message)
                    errors, changed = self._apply_extracted_fields(state, extracted)
                    if errors:
                        return self._response(
                            errors[0] + " Please send the corrected appointment details.",
                            state,
                        )
                    if changed:
                        return self._ready(state)
                    return self._response(
                        "Sure. Tell me which appointment detail you would like to change.",
                        state,
                    )
                if intent == "check_appointment":
                    return self._response(
                        "Your appointment is not booked yet. Please confirm or tell me "
                        "what you would like to change.",
                        state,
                        summary=format_summary(state["fields"]),
                    )
                return self._response(
                    "Please confirm the appointment, decline it, or tell me what you "
                    "would like to change.",
                    state,
                    summary=format_summary(state["fields"]),
                )

            extracted, gemini_failed = extract_patient_fields(message)
            pending_field = state.get("pending_field")
            if not extracted and pending_field and state["stage"] != "editing":
                extracted[pending_field] = message
            errors, changed = self._apply_extracted_fields(state, extracted)
            prefix = ""
            if errors:
                prefix = errors[0] + " "
            elif gemini_failed:
                prefix = "I couldn't reach the optional AI parser, but you can continue normally. "

            if not changed and state["stage"] == "editing":
                return self._response(
                    "I didn't find an appointment detail to update. Please tell me the "
                    "field and its new value.",
                    state,
                )
            if state["stage"] == "editing" and changed and not errors:
                return self._ready(state)
            if errors:
                follow_up = REQUIRED_FIELDS[state["pending_field"]]
                return self._response(prefix + follow_up, state)
            return self._ready(state, prefix=prefix)

    def edit(self, conversation_id):
        with self.lock:
            state = self._get_state(conversation_id)
            if state["stage"] != "confirmation":
                raise ValueError("There is no appointment summary to edit.")
            state["stage"] = "editing"
            state["pending_field"] = None
            return self._response(
                "Tell me the appointment detail you would like to change.",
                state,
                summary=format_summary(state["fields"]),
            )

    def confirm(self, conversation_id):
        with self.lock:
            state = self._get_state(conversation_id)
            if state["stage"] == "booked":
                return self._response(
                    "This appointment is already confirmed.",
                    state,
                    summary=format_summary(state["fields"]),
                )
            if state["stage"] != "confirmation":
                raise ValueError("Complete the appointment summary before confirming.")
            fields = state["fields"]
            if any(not fields.get(field) for field in REQUIRED_FIELDS):
                state["stage"] = "collecting"
                return self._ready(state)
            if not self.database.is_available(fields):
                fields["preferred_time"] = ""
                state["stage"] = "collecting"
                state["pending_field"] = "preferred_time"
                return self._response(
                    "That appointment slot was just taken. "
                    + REQUIRED_FIELDS["preferred_time"],
                    state,
                )
            try:
                appointment_id = self.database.create_appointment(fields)
            except sqlite3.IntegrityError:
                fields["preferred_time"] = ""
                state["stage"] = "collecting"
                state["pending_field"] = "preferred_time"
                return self._response(
                    "That appointment slot was just taken. "
                    + REQUIRED_FIELDS["preferred_time"],
                    state,
                )
            state["appointment_id"] = appointment_id
            state["stage"] = "booked"
            return self._response(
                "Your appointment is confirmed! Appointment ID: " + appointment_id,
                state,
                summary=format_summary(fields),
                appointment_id=appointment_id,
            )

    def cancel_draft(self, conversation_id):
        with self.lock:
            state = self._get_state(conversation_id)
            if state["stage"] == "booked":
                raise ValueError("Use the appointment cancellation request instead.")
            state["fields"] = {}
            state["stage"] = "cancelled"
            state["pending_field"] = None
            return self._response("No appointment was booked; this request is cancelled.", state)
