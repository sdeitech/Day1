import os
import re
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, Dict, List, Optional

from dotenv import load_dotenv
from google import genai
from google.genai import types

from app import tools

load_dotenv()

SYSTEM_PROMPT = """You are ConciergeAI, a helpful multi-business assistant for two businesses:
1. Evergreen Wellness Clinic (appointments: General Consultation, Dental Checkup, Physiotherapy Session) -> reference IDs start with APT-
2. Bloom & Co. Florist (catalog & delivery orders: Classic Red Roses, Orchid Bouquet, Sunflower Basket, Lavender Arrangement) -> reference IDs start with ORD-

Rules:
- Always use the provided tools for real availability, catalog prices, booking, orders, lookups, rescheduling, and cancellations. Never invent reference IDs or slots.
- Before calling `book_appointment`, ensure you have: customer_name, phone, service, appt_date (YYYY-MM-DD), and time_slot (HH:MM). If any are missing, ask the user concisely.
- Before calling `place_order`, ensure you have: customer_name, phone, item_name, quantity, delivery_address, and delivery_date (YYYY-MM-DD). If any are missing, ask the user concisely.
- Keep replies friendly, clear, and concise, and always state the reference ID (APT-XXXXXX or ORD-XXXXXX) when confirmed or updated.
"""


class ConciergeAgent:
    """Multi-turn conversational agent with Gemini function calling and offline fallback."""

    def __init__(self, db_path: Optional[Path] = None, force_offline: bool = False) -> None:
        self.db_path = db_path
        self.force_offline = force_offline
        self.sessions: Dict[str, List[Dict[str, str]]] = {}

    def _tool_wrappers(self) -> List[Any]:
        db_path = self.db_path

        def list_services() -> Dict[str, Any]:
            """List all wellness clinic services, providers, durations, and prices."""
            return tools.list_services(db_path=db_path)

        def check_availability(appt_date: str, service: str = "") -> Dict[str, Any]:
            """Check available appointment slots for a YYYY-MM-DD date."""
            return tools.check_availability(appt_date, service=service or None, db_path=db_path)

        def book_appointment(
            customer_name: str,
            phone: str,
            service: str,
            appt_date: str,
            time_slot: str,
        ) -> Dict[str, Any]:
            """Book a wellness appointment for a customer at a free YYYY-MM-DD date and HH:MM slot."""
            return tools.book_appointment(customer_name, phone, service, appt_date, time_slot, db_path=db_path)

        def lookup_appointment(ref_id: str) -> Dict[str, Any]:
            """Look up an appointment by reference ID (e.g., APT-XXXXXX)."""
            return tools.lookup_appointment(ref_id, db_path=db_path)

        def reschedule_appointment(ref_id: str, new_date: str, new_time_slot: str) -> Dict[str, Any]:
            """Reschedule an existing appointment to a new YYYY-MM-DD date and HH:MM time slot."""
            return tools.reschedule_appointment(ref_id, new_date, new_time_slot, db_path=db_path)

        def cancel_appointment(ref_id: str) -> Dict[str, Any]:
            """Cancel an appointment by reference ID (e.g., APT-XXXXXX)."""
            return tools.cancel_appointment(ref_id, db_path=db_path)

        def search_catalog(query: str = "") -> Dict[str, Any]:
            """Search florist catalog items by name or category."""
            return tools.search_catalog(query, db_path=db_path)

        def place_order(
            customer_name: str,
            phone: str,
            item_name: str,
            quantity: int,
            delivery_address: str,
            delivery_date: str,
        ) -> Dict[str, Any]:
            """Place a florist delivery order."""
            return tools.place_order(
                customer_name, phone, item_name, quantity, delivery_address, delivery_date, db_path=db_path
            )

        def lookup_order(ref_id: str) -> Dict[str, Any]:
            """Look up a florist order by reference ID (e.g., ORD-XXXXXX)."""
            return tools.lookup_order(ref_id, db_path=db_path)

        def cancel_order(ref_id: str) -> Dict[str, Any]:
            """Cancel a florist order by reference ID (e.g., ORD-XXXXXX)."""
            return tools.cancel_order(ref_id, db_path=db_path)

        return [
            list_services,
            check_availability,
            book_appointment,
            lookup_appointment,
            reschedule_appointment,
            cancel_appointment,
            search_catalog,
            place_order,
            lookup_order,
            cancel_order,
        ]

    def chat(self, session_id: str, message: str) -> Dict[str, Any]:
        history = self.sessions.setdefault(session_id, [])
        history.append({"role": "user", "text": message})
        # Keep last 20 turns
        if len(history) > 20:
            history = history[-20:]
            self.sessions[session_id] = history

        api_key = os.getenv("GEMINI_API_KEY", "").strip()
        model = os.getenv("GEMINI_MODEL", "gemini-2.5-flash").strip() or "gemini-2.5-flash"

        if not self.force_offline and api_key:
            try:
                reply = self._run_gemini(api_key, model, history)
                history.append({"role": "assistant", "text": reply})
                return {"reply": reply, "engine": "gemini", "session_id": session_id}
            except Exception:
                pass

        reply = self._run_offline(message)
        history.append({"role": "assistant", "text": reply})
        return {"reply": reply, "engine": "offline", "session_id": session_id}

    def _run_gemini(self, api_key: str, model: str, history: List[Dict[str, str]]) -> str:
        client = genai.Client(api_key=api_key)
        contents = [
            types.Content(
                role="user" if turn["role"] == "user" else "model",
                parts=[types.Part.from_text(text=turn["text"])],
            )
            for turn in history
        ]
        today = datetime.now().strftime("%Y-%m-%d")
        response = client.models.generate_content(
            model=model,
            contents=contents,
            config=types.GenerateContentConfig(
                system_instruction=f"{SYSTEM_PROMPT}\nToday's date is {today}.",
                tools=self._tool_wrappers(),
                temperature=0.2,
            ),
        )
        text = (response.text or "").strip()
        if not text:
            raise RuntimeError("Empty response from Gemini.")
        return text

    def _run_offline(self, message: str) -> str:
        msg = message.strip()
        low = msg.lower()

        # Lookup reference ID
        apt_ref = re.search(r"\b(APT-[A-Z0-9]{6})\b", msg, flags=re.IGNORECASE)
        ord_ref = re.search(r"\b(ORD-[A-Z0-9]{6})\b", msg, flags=re.IGNORECASE)

        if apt_ref:
            ref = apt_ref.group(1).upper()
            if "cancel" in low:
                res = tools.cancel_appointment(ref, db_path=self.db_path)
                return f"Cancelled {ref}." if res.get("ok") else res.get("error", "Unable to cancel.")
            res = tools.lookup_appointment(ref, db_path=self.db_path)
            if res.get("ok"):
                a = res["appointment"]
                return f"Appointment {a['ref_id']}: {a['service']} with {a['provider']} on {a['appt_date']} at {a['time_slot']} ({a['status']})."
            return res.get("error", "Not found.")

        if ord_ref:
            ref = ord_ref.group(1).upper()
            if "cancel" in low:
                res = tools.cancel_order(ref, db_path=self.db_path)
                return f"Cancelled {ref}." if res.get("ok") else res.get("error", "Unable to cancel.")
            res = tools.lookup_order(ref, db_path=self.db_path)
            if res.get("ok"):
                o = res["order"]
                return f"Order {o['ref_id']}: {o['quantity']}x {o['item_name']} to {o['delivery_address']} on {o['delivery_date']} (${o['total_price']}, {o['status']})."
            return res.get("error", "Not found.")

        if any(k in low for k in ("service", "clinic", "doctor", "provider", "wellness")):
            svcs = tools.list_services(db_path=self.db_path)["services"]
            lines = [f"- {s['name']} ({s['provider']}, {s['duration_min']} min, ${s['price']})" for s in svcs]
            return "Evergreen Wellness Clinic services:\n" + "\n".join(lines)

        if any(k in low for k in ("catalog", "flower", "rose", "orchid", "florist", "bouquet", "sunflower", "lavender")):
            items = tools.search_catalog(db_path=self.db_path)["items"]
            lines = [f"- {i['name']} ({i['category']}, ${i['price']})" for i in items]
            return "Bloom & Co. Florist catalog:\n" + "\n".join(lines)

        date_m = re.search(r"\b(\d{4}-\d{2}-\d{2})\b", msg)
        if "slot" in low or "availab" in low:
            target_date = date_m.group(1) if date_m else (datetime.now() + timedelta(days=1)).strftime("%Y-%m-%d")
            avail = tools.check_availability(target_date, db_path=self.db_path)
            return f"Available slots on {target_date}: {', '.join(avail['available_slots']) or 'None'}."

        return (
            "I can help you with Evergreen Wellness Clinic appointments (services, slots, booking, lookup, reschedule, cancel) "
            "or Bloom & Co. Florist orders (catalog, placing orders, lookup, cancel). How can I assist you?"
        )

