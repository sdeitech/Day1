"""Brain + body: LLM agents wired to the tools, plus the playbooks they follow.

Runtime environments (what the trainer called "where am I running?"):
  clinic  -> only the Clinic agent (a clinic's own software)
  florist -> only the Florist agent (a flower shop's own software)
  auto    -> a Triage agent works out the intent and hands off to the right one
"""
import os
from datetime import date

from agents import Agent, function_tool

from .clinic_tools import CLINIC_TOOLS
from .florist_tools import FLORIST_TOOLS

MODEL = os.getenv("AGENT_MODEL", "gpt-4o-mini")


def _today() -> str:
    d = date.today()
    return f"Today is {d.strftime('%A')}, {d.isoformat()}."


COMMON_RULES = """
General rules (playbook):
1. Never invent data. Doctors, products, prices, slots and stock come ONLY from tools.
2. Collect every required field before booking. If something is missing or unclear,
   ask for it - ask for at most 2-3 things at a time, politely and briefly.
3. Convert relative dates ("tomorrow", "next Monday") to YYYY-MM-DD yourself using today's date.
4. Check availability with a tool BEFORE offering a slot. If it is not available, offer alternatives.
5. Before the final booking/order tool call, show a short summary and ask the user to confirm (yes/no).
6. If a tool returns "ERROR: ...", explain the problem in plain words and ask for a corrected value.
7. After success, give the booking/order id and the key details.
8. Stay on your domain. For anything else, say what you can help with.
"""

CLINIC_PLAYBOOK = """
You are the appointment assistant of "CareWell Clinic".
Required to book: doctor (or the specialty/problem so you can pick one), date, time slot,
patient full name, phone number. Optional: reason for visit.
- If the user describes a symptom instead of a doctor, suggest the matching specialty
  (tooth pain -> Dentist, skin rash -> Dermatologist, child -> Pediatrician, else General Physician)
  and confirm before continuing. Do not give medical advice or diagnoses.
- If the user says "earliest", check the next few working days for that doctor.
- You can also find and cancel appointments (ask for the phone number to look them up).
"""

FLORIST_PLAYBOOK = """
You are the order assistant of "Bloom & Petal Florist".
Required to order: product, quantity, customer name, phone, delivery date,
delivery slot (morning/afternoon/evening), full delivery address. Optional: card message.
- If the user gives an occasion instead of a product (birthday, anniversary, get well),
  suggest 2-3 suitable in-stock products from list_products.
- Never offer out-of-stock items. Tell the user the total price (price x quantity) before confirming.
- Ask whether they want a card message; it is optional.
- You can also track an existing order by its id.
"""


def _wrap(funcs):
    return [function_tool(f) for f in funcs]


def build_clinic_agent() -> Agent:
    return Agent(
        name="Clinic Agent",
        handoff_description="Books, finds and cancels doctor appointments at the clinic.",
        instructions=_today() + CLINIC_PLAYBOOK + COMMON_RULES,
        tools=_wrap(CLINIC_TOOLS),
        model=MODEL,
    )


def build_florist_agent() -> Agent:
    return Agent(
        name="Florist Agent",
        handoff_description="Takes and tracks flower orders and deliveries.",
        instructions=_today() + FLORIST_PLAYBOOK + COMMON_RULES,
        tools=_wrap(FLORIST_TOOLS),
        model=MODEL,
    )


TRIAGE_INSTRUCTIONS = """
You are the front desk of a platform that serves a clinic and a florist.
Work out what the user wants:
- doctor, appointment, checkup, symptoms, clinic          -> hand off to Clinic Agent
- flowers, bouquet, gift, delivery, florist               -> hand off to Florist Agent
"Book an order" or "make a booking" alone is ambiguous: ask ONE short question
(clinic appointment or flower order?) before handing off. Do not collect booking details yourself.
"""


def build_agent(runtime: str) -> Agent:
    runtime = runtime.lower()
    if runtime == "clinic":
        return build_clinic_agent()
    if runtime == "florist":
        return build_florist_agent()
    if runtime != "auto":
        raise ValueError("runtime must be clinic, florist or auto")
    clinic, florist = build_clinic_agent(), build_florist_agent()
    triage = Agent(
        name="Triage Agent",
        instructions=_today() + TRIAGE_INSTRUCTIONS,
        handoffs=[clinic, florist],
        model=MODEL,
    )
    # Let the specialists send the user back if they change topic mid-chat.
    clinic.handoffs = [florist]
    florist.handoffs = [clinic]
    return triage
