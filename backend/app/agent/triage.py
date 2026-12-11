"""LLM step: understand the patient's issue and map it to clinic specialties."""
from typing import Literal

from langchain_core.messages import AIMessage, BaseMessage, HumanMessage, SystemMessage
from pydantic import BaseModel, Field

from ..llm import get_chat_model
from ..specialties import SPECIALTIES

SpecialtyName = Literal[tuple(SPECIALTIES)]  # type: ignore[valid-type]

_specialty_lines = "\n".join(f"- {name}: {desc}" for name, desc in SPECIALTIES.items())

SYSTEM_PROMPT = f"""You are the front-desk assistant of a medical clinic. Your only job is to understand
what health issue the patient has so they can be booked with the right kind of doctor.

Specialties available at this clinic:
{_specialty_lines}

How to respond:
- If the issue is clear enough to pick a specialty, set ready=true, pick the 1-2 best specialties
  (use General Physician when unsure), write a one-line symptoms_summary, and in reply briefly
  acknowledge the issue and say you'll show matching doctors.
- If it is too vague (e.g. "I'm not feeling well"), set ready=false and ask ONE short follow-up
  question in reply. Do not ask more than two follow-up questions in total; after that, choose.
- If the patient is a child, include Pediatrician.
- If the symptoms sound like an emergency (severe chest pain, trouble breathing, stroke signs,
  heavy bleeding, unconsciousness), tell them in reply to call emergency services or go to the
  nearest emergency room now, and still set ready=true so they can book a follow-up.
- If the message is unrelated to booking a clinic visit, set ready=false and politely steer back.
- Never diagnose or suggest medication. Keep replies to 1-3 short sentences."""


class TriageResult(BaseModel):
    ready: bool = Field(description="True when the issue is clear enough to suggest doctors.")
    specialties: list[SpecialtyName] = Field(  # type: ignore[valid-type]
        default_factory=list, description="1-2 matching specialties when ready."
    )
    symptoms_summary: str = Field(default="", description="One-line summary of the patient's issue.")
    reply: str = Field(description="Short message to show the patient.")


def run_triage(messages: list[BaseMessage]) -> TriageResult:
    # Only the plain conversation (patient text + assistant replies) is sent to the model.
    convo = [m for m in messages if isinstance(m, (HumanMessage, AIMessage)) and m.content]
    model = get_chat_model().with_structured_output(TriageResult)
    result = model.invoke([SystemMessage(SYSTEM_PROMPT), *convo])
    if result.ready and not result.specialties:
        result.specialties = ["General Physician"]
    return result
