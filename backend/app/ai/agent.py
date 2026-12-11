"""The receptionist agent: one patient utterance in, one spoken reply out, with tool calls in between."""
from __future__ import annotations

import json
import logging
import uuid
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field

from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.prompts.receptionist import build_system_prompt
from app.ai.providers.base import LLMProvider
from app.ai.safety import detect_emergency, emergency_response, extract_times, format_times, ungrounded_times
from app.ai.tools import TOOL_SPECS, ToolExecutor, filler_for
from app.core.config import Settings
from app.core.timeutils import clinic_now
from app.models import Clinic, MessageRole
from app.services import conversation_service
from app.sessions.state import SessionState

log = logging.getLogger(__name__)

InterimCallback = Callable[[str], Awaitable[None]]

FALLBACK_REPLY = (
    "I'm sorry, I'm having trouble completing that right now. Let me connect you with a receptionist who can help."
)


@dataclass
class TurnResult:
    reply: str
    interim: list[str] = field(default_factory=list)
    tool_calls: list[str] = field(default_factory=list)
    handover: bool = False
    emergency: bool = False
    regrounded: bool = False


class ReceptionistAgent:
    def __init__(self, llm: LLMProvider, settings: Settings):
        self.llm = llm
        self.settings = settings

    def _system_prompt(self, clinic: Clinic, state: SessionState) -> str:
        return build_system_prompt(
            clinic_name=clinic.name, clinic_phone=clinic.phone, clinic_address=clinic.address,
            timezone=clinic.timezone, emergency_number=clinic.emergency_number,
            now=clinic_now(clinic.timezone), context=state.context_summary(),
        )

    async def _persist(self, db: AsyncSession, state: SessionState, role: MessageRole, content: str | None,
                       tool_name: str | None = None, payload: dict | None = None) -> None:
        if state.transcript_consent:
            await conversation_service.add_message(db, uuid.UUID(state.session_id), role, content, tool_name, payload)

    async def run_turn(
        self, db: AsyncSession, state: SessionState, clinic: Clinic, user_text: str,
        on_interim: InterimCallback | None = None,
    ) -> TurnResult:
        state.turn += 1
        user_text = user_text.strip()
        await self._persist(db, state, MessageRole.USER, user_text)

        # Safety first: emergencies bypass the LLM entirely (first occurrence per conversation).
        if not state.emergency_flagged and detect_emergency(user_text):
            state.emergency_flagged = True
            await conversation_service.flag_emergency(db, uuid.UUID(state.session_id))
            reply = emergency_response(user_text, clinic.emergency_number, clinic.phone)
            state.history += [{"role": "user", "content": user_text}, {"role": "assistant", "content": reply}]
            await self._persist(db, state, MessageRole.ASSISTANT, reply)
            log.warning("Emergency language detected; emergency guidance given")
            return TurnResult(reply=reply, emergency=True)

        state.history.append({"role": "user", "content": user_text})
        executor = ToolExecutor(db, state, clinic, self.settings)
        result = TurnResult(reply="")

        for _ in range(self.settings.llm_max_tool_rounds):
            messages = [{"role": "system", "content": self._system_prompt(clinic, state)}, *state.history]
            response = await self.llm.complete(messages, TOOL_SPECS)

            if not response.tool_calls:
                reply = (response.content or "").strip() or "Sorry, could you say that again?"
                grounded: set = set()
                for m in state.history:
                    if m.get("role") in ("tool", "user"):
                        grounded |= extract_times(str(m.get("content") or ""))
                invented = ungrounded_times(reply, grounded)
                if invented and not result.regrounded:
                    # The model offered times no tool returned: make it check real availability instead.
                    log.error("Ungrounded times %s in reply; asking model to re-check", format_times(invented))
                    result.regrounded = True
                    state.history.append({"role": "user", "content": (
                        f"[System note: {format_times(invented)} did not come from check_availability and are not "
                        "real. Call check_availability and offer only the times it returns.]")})
                    continue
                result.reply = reply
                break

            state.history.append({
                "role": "assistant",
                "content": response.content,
                "tool_calls": [
                    {"id": c.id, "type": "function", "function": {"name": c.name, "arguments": c.arguments},
                     **({"extra": c.extra} if c.extra else {})}
                    for c in response.tool_calls
                ],
            })
            if on_interim and not result.interim:
                spoken = (response.content or "").strip() or next(
                    (f for c in response.tool_calls if (f := filler_for(c.name, c.arguments))), None
                )
                if spoken:
                    result.interim.append(spoken)
                    await on_interim(spoken)

            for call in response.tool_calls:
                outcome = await executor.execute(call.name, call.arguments)
                result.tool_calls.append(call.name)
                log.info("tool=%s ok=%s status=%s", call.name, outcome.get("ok"), outcome.get("status") or outcome.get("error"))
                state.history.append({"role": "tool", "tool_call_id": call.id, "content": json.dumps(outcome, default=str)})
                await self._persist(
                    db, state, MessageRole.TOOL, None, call.name,
                    {"arguments": _safe_json(call.arguments), "result": outcome},
                )
        else:
            log.error("Tool-call round limit reached; handing over")
            result.reply = FALLBACK_REPLY
            await executor.execute("transfer_to_human", json.dumps({"reason": "agent could not complete request"}))

        result.handover = executor.handover_requested
        state.history.append({"role": "assistant", "content": result.reply})
        await self._persist(db, state, MessageRole.ASSISTANT, result.reply)
        return result


def _safe_json(raw: str):
    try:
        return json.loads(raw)
    except (json.JSONDecodeError, TypeError):
        return raw
