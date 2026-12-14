"""Clinic receptionist agent for appointments, FAQs, and staff handover."""

import os
import re
from pathlib import Path
from typing import Any, Dict, List, Optional

from appointment_store import AppointmentStore
from clinic_data import (
    CLINIC_INFO,
    DOCTORS,
    MEDICAL_KEYWORDS,
    URGENT_KEYWORDS,
)


def _load_env_key() -> Optional[str]:
    key = os.environ.get("GEMINI_API_KEY")
    if key:
        return key
    env_path = Path(".env")
    if env_path.exists():
        for line in env_path.read_text(encoding="utf-8").splitlines():
            if line.strip().startswith("GEMINI_API_KEY="):
                return line.split("=", 1)[1].strip().strip('"').strip("'")
    return None

DAYS_OF_WEEK = [
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
    "Sunday",
]


class ClinicAgent:
    """Conversational agent for clinic reception tasks."""

    def __init__(
        self,
        store: Optional[AppointmentStore] = None,
        use_llm: Optional[bool] = None,
    ) -> None:
        self.store = store or AppointmentStore()
        self.pending_action: Optional[str] = None
        self.pending_data: Dict[str, Any] = {}
        self.handed_over: bool = False
        self._chat = None

        api_key = _load_env_key()
        if use_llm is None:
            use_llm = bool(api_key)
        if use_llm and api_key:
            self._init_gemini(api_key)

    def _init_gemini(self, api_key: str) -> None:
        from google import genai
        from google.genai import types

        doctors_summary = "\n".join(
            f"- {d.id}: {d.name} ({d.specialty}), Timings: {d.timings}, "
            f"Fee: ${d.fee}, Days: {', '.join(d.available_days)}, Slots: {', '.join(d.slots)}"
            for d in DOCTORS.values()
        )
        system_instruction = (
            f"You are the friendly, concise receptionist for {CLINIC_INFO['name']}.\n"
            f"Location: {CLINIC_INFO['address']}. {CLINIC_INFO['parking']}\n"
            f"Phone: {CLINIC_INFO['phone']}\n"
            f"General Timings: {CLINIC_INFO['general_timings']}\n"
            f"Staff Desk: {CLINIC_INFO['staff_desk']}\n\n"
            f"Doctors:\n{doctors_summary}\n\n"
            "Rules:\n"
            "1. Use the provided tools to check slots, book, reschedule, cancel, or list appointments.\n"
            "2. For ANY medical advice, symptoms, diagnosis, prescriptions, or urgent/emergency situations, "
            "call handover_to_staff immediately and do not give medical advice.\n"
            "3. Keep responses clear, warm, and concise."
        )

        def get_available_slots(doctor_id: str, day: str) -> List[str]:
            """Get available appointment slots for a doctor_id (dr_smith, dr_patel, dr_lee) on a given day."""
            return self.store.get_available_slots(doctor_id, day)

        def book_appointment(patient_name: str, doctor_id: str, day: str, slot: str) -> str:
            """Book an appointment. doctor_id must be dr_smith, dr_patel, or dr_lee."""
            try:
                appt = self.store.book(patient_name, doctor_id, day, slot)
                doc = DOCTORS[doctor_id]
                return (
                    f"Booked! ID: {appt.appointment_id}, Patient: {appt.patient_name}, "
                    f"Doctor: {doc.name}, When: {appt.day} at {appt.slot}, Fee: ${doc.fee}"
                )
            except ValueError as exc:
                return f"Error: {exc}"

        def reschedule_appointment(appointment_id: str, new_day: str, new_slot: str) -> str:
            """Reschedule an existing appointment by its 6-character appointment_id."""
            try:
                appt = self.store.reschedule(appointment_id, new_day, new_slot)
                doc = DOCTORS[appt.doctor_id]
                return f"Rescheduled {appt.appointment_id} with {doc.name} to {appt.day} at {appt.slot}."
            except ValueError as exc:
                return f"Error: {exc}"

        def cancel_appointment(appointment_id: str) -> str:
            """Cancel an existing appointment by its 6-character appointment_id."""
            try:
                appt = self.store.cancel(appointment_id)
                return f"Cancelled appointment {appt.appointment_id}."
            except ValueError as exc:
                return f"Error: {exc}"

        def list_appointments() -> str:
            """List all currently booked appointments."""
            active = self.store.list_active()
            if not active:
                return "No active appointments."
            return "\n".join(
                f"{a.appointment_id}: {a.patient_name} with {DOCTORS[a.doctor_id].name} on {a.day} at {a.slot}"
                for a in active
            )

        def handover_to_staff(reason: str, is_urgent: bool = False) -> str:
            """Hand over the conversation to clinic staff for medical or urgent matters."""
            self.handed_over = True
            prefix = (
                "URGENT: Advise calling 911 if life-threatening. "
                if is_urgent
                else "Medical query: "
            )
            return f"{prefix}Handed over to {CLINIC_INFO['staff_desk']} (Reason: {reason})."

        self._client = genai.Client(api_key=api_key)
        self._chat = self._client.chats.create(
            model="gemini-2.5-flash",
            config=types.GenerateContentConfig(
                system_instruction=system_instruction,
                tools=[
                    get_available_slots,
                    book_appointment,
                    reschedule_appointment,
                    cancel_appointment,
                    list_appointments,
                    handover_to_staff,
                ],
            ),
        )

    def handle_message(self, message: str) -> str:
        text = message.strip()
        if not text:
            return "How can I help you today? I can book, reschedule, or cancel appointments, or answer questions about timings, fees, and location."

        if self._chat is not None:
            try:
                response = self._chat.send_message(text)
                return response.text or "I'm sorry, I didn't catch that. Could you rephrase?"
            except Exception:
                return self._handle_rule_based(text)

        return self._handle_rule_based(text)

    def _handle_rule_based(self, text: str) -> str:

        lower = text.lower()

        # 1. Safety first: urgent or medical queries -> immediate staff handover
        if self._contains_keyword(lower, URGENT_KEYWORDS):
            self.handed_over = True
            self._reset_pending()
            return (
                "This sounds urgent. If this is a life-threatening emergency, "
                "please call 911 (or your local emergency number) immediately.\n"
                f"I am handing you over to our staff right away: {CLINIC_INFO['staff_desk']}."
            )

        if self._contains_keyword(lower, MEDICAL_KEYWORDS):
            self.handed_over = True
            self._reset_pending()
            return (
                "I cannot provide medical advice, diagnoses, or prescription guidance. "
                f"I am handing you over to our clinical staff: {CLINIC_INFO['staff_desk']}."
            )

        # Allow cancelling an in-progress flow
        if lower in {"nevermind", "never mind", "stop", "exit", "quit"}:
            self._reset_pending()
            return "No problem. Let me know if you need anything else!"

        # 2. Continue multi-turn appointment flow if active
        if self.pending_action:
            return self._continue_pending_flow(text)

        # 3. Detect appointment intents (check reschedule/cancel before book/schedule)
        if "reschedule" in lower or "change appointment" in lower or "move appointment" in lower:
            self.pending_action = "reschedule"
            self.pending_data = {}
            self._extract_entities(text)
            return self._continue_pending_flow(text, initial=True)

        if "cancel" in lower:
            self.pending_action = "cancel"
            self.pending_data = {}
            self._extract_entities(text)
            return self._continue_pending_flow(text, initial=True)

        if any(w in lower for w in ("book", "make an appointment", "new appointment")) or re.search(r"\bschedule\b", lower):
            self.pending_action = "book"
            self.pending_data = {}
            self._extract_entities(text)
            return self._continue_pending_flow(text, initial=True)

        if "my appointments" in lower or "list appointments" in lower:
            active = self.store.list_active()
            if not active:
                return "There are currently no booked appointments."
            lines = [
                f"- {a.appointment_id}: {a.patient_name} with {DOCTORS[a.doctor_id].name} on {a.day} at {a.slot}"
                for a in active
            ]
            return "Active appointments:\n" + "\n".join(lines)

        # 4. FAQ intents: location, fees, timings, doctors
        if any(w in lower for w in ("location", "address", "where", "parking", "directions")):
            return (
                f"{CLINIC_INFO['name']} is located at {CLINIC_INFO['address']}.\n"
                f"{CLINIC_INFO['parking']}\n"
                f"Phone: {CLINIC_INFO['phone']}"
            )

        if any(w in lower for w in ("fee", "fees", "cost", "price", "charge", "how much")):
            doc_id = self._match_doctor(lower)
            if doc_id:
                doc = DOCTORS[doc_id]
                return f"The consultation fee for {doc.name} ({doc.specialty}) is ${doc.fee}."
            lines = [f"- {d.name} ({d.specialty}): ${d.fee}" for d in DOCTORS.values()]
            return "Consultation fees:\n" + "\n".join(lines)

        if any(w in lower for w in ("timing", "timings", "hours", "open", "schedule", "available", "when")):
            doc_id = self._match_doctor(lower)
            if doc_id:
                doc = DOCTORS[doc_id]
                return (
                    f"{doc.name} ({doc.specialty}) is available {doc.timings}.\n"
                    f"Slots: {', '.join(doc.slots)}"
                )
            lines = [f"- {d.name} ({d.specialty}): {d.timings}" for d in DOCTORS.values()]
            return (
                f"Clinic hours: {CLINIC_INFO['general_timings']}\n"
                "Doctor timings:\n" + "\n".join(lines)
            )

        if any(w in lower for w in ("doctor", "doctors", "specialist")):
            lines = [
                f"- {d.name} ({d.specialty}) | {d.timings} | Fee: ${d.fee}"
                for d in DOCTORS.values()
            ]
            return "Our doctors:\n" + "\n".join(lines)

        return (
            "I can help you book, reschedule, or cancel an appointment, or answer questions "
            "about our timings, fees, and location. For medical or urgent matters, I will "
            "connect you with our staff."
        )

    def _continue_pending_flow(self, text: str, initial: bool = False) -> str:
        if not initial:
            self._extract_entities(text)

        if self.pending_action == "book":
            return self._handle_book_flow(text, initial)
        if self.pending_action == "reschedule":
            return self._handle_reschedule_flow()
        if self.pending_action == "cancel":
            return self._handle_cancel_flow()

        self._reset_pending()
        return "Something went wrong. How can I help you?"

    def _handle_book_flow(self, text: str, initial: bool) -> str:
        if "doctor_id" not in self.pending_data:
            doc_list = ", ".join(f"{d.name} ({d.specialty})" for d in DOCTORS.values())
            return f"Which doctor would you like to book with? Our doctors are: {doc_list}."

        doc = DOCTORS[self.pending_data["doctor_id"]]

        if "day" not in self.pending_data:
            return (
                f"Which day would you like to see {doc.name}? "
                f"Available days: {', '.join(doc.available_days)}."
            )

        day = self.pending_data["day"]
        if day not in doc.available_days:
            self.pending_data.pop("day", None)
            return (
                f"{doc.name} is not available on {day}. "
                f"Please choose from: {', '.join(doc.available_days)}."
            )

        if "slot" not in self.pending_data:
            available = self.store.get_available_slots(doc.id, day)
            if not available:
                self.pending_data.pop("day", None)
                return f"Sorry, {doc.name} has no available slots on {day}. Please pick another day."
            return f"Available slots for {doc.name} on {day}: {', '.join(available)}. Which time works for you?"

        if "patient_name" not in self.pending_data:
            # If this is a follow-up turn where the user just typed their name
            if not initial and not self._looks_like_only_slot_or_day(text):
                self.pending_data["patient_name"] = text.strip()
            else:
                return "What is the patient's full name?"

        try:
            appt = self.store.book(
                patient_name=self.pending_data["patient_name"],
                doctor_id=doc.id,
                day=day,
                slot=self.pending_data["slot"],
            )
            self._reset_pending()
            return (
                f"Appointment confirmed! ID: {appt.appointment_id}\n"
                f"Patient: {appt.patient_name}\n"
                f"Doctor: {doc.name} ({doc.specialty})\n"
                f"When: {appt.day} at {appt.slot}\n"
                f"Fee: ${doc.fee}"
            )
        except ValueError as exc:
            self.pending_data.pop("slot", None)
            return f"{exc} Please choose another slot."

    def _handle_reschedule_flow(self) -> str:
        if "appointment_id" not in self.pending_data:
            return "Please provide your appointment ID (e.g., A1B2C3) to reschedule."

        appt_id = self.pending_data["appointment_id"]
        appt = self.store.get(appt_id)
        if not appt or appt.status != "booked":
            self._reset_pending()
            return f"Active appointment '{appt_id}' was not found."

        doc = DOCTORS[appt.doctor_id]
        if "day" not in self.pending_data:
            return (
                f"Rescheduling {appt_id} with {doc.name}. "
                f"Which new day would you like? ({', '.join(doc.available_days)})"
            )

        day = self.pending_data["day"]
        if "slot" not in self.pending_data:
            available = self.store.get_available_slots(doc.id, day)
            if not available:
                self.pending_data.pop("day", None)
                return f"No slots available on {day} for {doc.name}. Please choose another day."
            return f"Available slots on {day}: {', '.join(available)}. Which slot would you like?"

        try:
            updated = self.store.reschedule(appt_id, day, self.pending_data["slot"])
            self._reset_pending()
            return (
                f"Appointment {updated.appointment_id} rescheduled!\n"
                f"Doctor: {doc.name}\n"
                f"New time: {updated.day} at {updated.slot}"
            )
        except ValueError as exc:
            self.pending_data.pop("slot", None)
            return f"{exc} Please choose another slot."

    def _handle_cancel_flow(self) -> str:
        if "appointment_id" not in self.pending_data:
            return "Please provide your appointment ID (e.g., A1B2C3) to cancel."

        appt_id = self.pending_data["appointment_id"]
        try:
            cancelled = self.store.cancel(appt_id)
            doc = DOCTORS[cancelled.doctor_id]
            self._reset_pending()
            return (
                f"Appointment {cancelled.appointment_id} with {doc.name} "
                f"on {cancelled.day} at {cancelled.slot} has been cancelled."
            )
        except ValueError as exc:
            self._reset_pending()
            return str(exc)

    def _extract_entities(self, text: str) -> None:
        lower = text.lower()

        if "doctor_id" not in self.pending_data:
            doc_id = self._match_doctor(lower)
            if doc_id:
                self.pending_data["doctor_id"] = doc_id

        if "day" not in self.pending_data:
            for day in DAYS_OF_WEEK:
                if day.lower() in lower:
                    self.pending_data["day"] = day
                    break

        if "slot" not in self.pending_data:
            slot = self._match_slot(text)
            if slot:
                self.pending_data["slot"] = slot

        if "appointment_id" not in self.pending_data:
            for candidate in re.findall(r"\b([A-Za-z0-9]{6})\b", text):
                upper_id = candidate.upper()
                if self.store.get(upper_id):
                    self.pending_data["appointment_id"] = upper_id
                    break

        if "patient_name" not in self.pending_data:
            name_match = re.search(r"\bfor\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)*)", text)
            if name_match:
                self.pending_data["patient_name"] = name_match.group(1)

    @staticmethod
    def _match_doctor(lower_text: str) -> Optional[str]:
        if "smith" in lower_text or "elena" in lower_text or "general" in lower_text:
            return "dr_smith"
        if "patel" in lower_text or "arjun" in lower_text or "dermatolog" in lower_text:
            return "dr_patel"
        if "lee" in lower_text or "hannah" in lower_text or "pediatric" in lower_text:
            return "dr_lee"
        return None

    @staticmethod
    def _match_slot(text: str) -> Optional[str]:
        match = re.search(r"\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b", text, re.IGNORECASE)
        if not match:
            return None
        hour = int(match.group(1))
        minute = match.group(2) or "00"
        ampm = match.group(3).upper()
        return f"{hour:02d}:{minute} {ampm}"

    @staticmethod
    def _contains_keyword(lower_text: str, keywords: set) -> bool:
        return any(kw in lower_text for kw in keywords)

    def _looks_like_only_slot_or_day(self, text: str) -> bool:
        lower = text.lower()
        return any(d.lower() in lower for d in DAYS_OF_WEEK) or bool(self._match_slot(text))

    def _reset_pending(self) -> None:
        self.pending_action = None
        self.pending_data = {}


def main() -> None:
    store = AppointmentStore(Path("appointments.json"))
    agent = ClinicAgent(store=store)
    print(f"Welcome to {CLINIC_INFO['name']}! Type 'exit' to quit.\n")
    while True:
        try:
            user_input = input("You: ").strip()
        except (EOFError, KeyboardInterrupt):
            print("\nGoodbye!")
            break
        if user_input.lower() in {"exit", "quit"}:
            print("Goodbye!")
            break
        reply = agent.handle_message(user_input)
        print(f"Agent: {reply}\n")


if __name__ == "__main__":
    main()
