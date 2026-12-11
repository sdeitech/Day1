"""Graph nodes. Domain-neutral: everything domain-specific comes from the Domain Registry."""
from __future__ import annotations

import asyncio
import re
import uuid
from datetime import datetime, timezone
from typing import Any

from app.booking import messages as M
from app.core.llm import LLMUnavailable
from app.core.state import GraphState, IntentParseResult, Task
from app.domains.common.contracts import DISCOVERY_ACTIONS, MANAGE_ACTIONS, Action, RequestContext
from app.observability.logging import get_logger
from app.orchestration.runtime import rt

log = get_logger("graph")

MEDICAL_SAFETY_TEXT = (
    "I can't give medical advice, diagnoses or medication guidance. I can only help you book, change or cancel an "
    "appointment with a doctor. If this could be an emergency, call your local emergency number (112 in India) now.")
MAX_TASKS_KEPT = 10


def _ctx(state: GraphState) -> RequestContext:
    return RequestContext(tenant_id=state["tenant_id"], user_id=state["user_id"],
                          timezone=state.get("timezone") or "UTC", now_utc=datetime.now(timezone.utc))


def _domains_text() -> str:
    return " or ".join(m.descriptor.display_name.lower() for m in rt().registry.all())


def _waiting_task(tasks: list[Task]) -> Task | None:
    for t in reversed(tasks):
        if t.get("stage") in ("COLLECTING", "MANAGE") and t.get("pending_field"):
            return t
    return None


def _new_task(domain: str | None, action: Action | None, fields: dict[str, str], ref: str | None,
              group_id: str | None) -> Task:
    action = action or Action.CREATE_BOOKING
    return Task(task_id=str(uuid.uuid4()), domain=domain, action=action.value,
                stage="MANAGE" if action in MANAGE_ACTIONS else "COLLECTING", raw_fields=dict(fields), inputs={},
                missing=[], errors={}, pending_field=None, booking_id=None, target_booking_id=None,
                booking_reference=ref, group_id=group_id)


def _compatible(task: Task, domain: str | None, action: Action | None) -> bool:
    if domain is not None and task.get("domain") not in (None, domain):
        return False
    if action is None:
        return True
    current = Action(task["action"])
    if action == current:
        return True
    return current in DISCOVERY_ACTIONS and action in DISCOVERY_ACTIONS


async def _parse(state: GraphState, text: str, ctx: RequestContext, active: Task | None) -> tuple[IntentParseResult, str | None]:
    runtime = rt()
    if runtime.claude is not None and state.get("llm_calls", 0) < runtime.settings.llm_max_calls_per_turn:
        context = {
            "today": ctx.now_utc.astimezone().date().isoformat(), "user_timezone": ctx.timezone,
            "active_request": None if active is None else {
                "domain": active.get("domain"), "action": active.get("action"),
                "known_fields": sorted(active.get("raw_fields", {})), "asked_for_field": active.get("pending_field"),
            },
        }
        try:
            return await runtime.claude.parse(text, ctx, context), None
        except LLMUnavailable as exc:
            log.warning("Claude unavailable, using offline parser", extra={"ctx": {"reason": str(exc)}})
            return runtime.offline.parse(text, ctx), "(Claude was unavailable for this message, so I used simple offline understanding.)"
    return runtime.offline.parse(text, ctx), None


# ---------------------------------------------------------------- understand
async def understand(state: GraphState) -> dict[str, Any]:
    text = state["event"]["text"]
    ctx = _ctx(state)
    tasks: list[Task] = [dict(t) for t in (state.get("tasks") or [])]  # type: ignore[misc]
    active = _waiting_task(tasks)
    result, note = await _parse(state, text, ctx, active)
    llm_calls = state.get("llm_calls", 0) + (1 if result.parser == "claude" else 0)
    out: list[dict] = [M.text(note)] if note else []

    if result.out_of_scope == "medical_advice":
        out.append(M.text(MEDICAL_SAFETY_TEXT))
        return {"tasks": tasks, "outbound": state.get("outbound", []) + out, "llm_calls": llm_calls,
                "parser_used": result.parser}

    unsupported: list[str] = []
    created: list[Task] = []
    filled_active: set[str] = set()
    group_id = str(uuid.uuid4()) if sum(1 for i in result.intents if i.domain or i.unsupported_domain) > 1 else None
    for intent in result.intents:
        if intent.unsupported_domain and not intent.domain:
            unsupported.append(intent.unsupported_domain)
            continue
        if active is not None and active not in created and _compatible(active, intent.domain, intent.action):
            if active.get("domain") is None and intent.domain:
                active["domain"] = intent.domain
            active["raw_fields"].update(intent.fields)
            if intent.booking_reference:
                active["booking_reference"] = intent.booking_reference
            filled_active.update(intent.fields)
            continue
        t = _new_task(intent.domain, intent.action, intent.fields, intent.booking_reference, group_id)
        created.append(t)
        tasks.append(t)

    # The user's reply to "what is X?" may not look like a booking request at all: take it as the answer.
    pending = active.get("pending_field") if active else None
    if active is not None and pending and pending not in filled_active and not created:
        active["raw_fields"][pending] = text.strip()
        filled_active.add(pending)

    if unsupported:
        out.append(M.text(f"Sorry, I can't book {', '.join(sorted(set(unsupported)))} yet. "
                          f"I can help with {_domains_text()}."))
    if not created and not filled_active and not unsupported:
        out.append(M.text(f"I can help you book {_domains_text()}. What would you like to do?"))
    return {"tasks": tasks[-MAX_TASKS_KEPT:], "outbound": state.get("outbound", []) + out,
            "llm_calls": llm_calls, "parser_used": result.parser}


# --------------------------------------------------------------------- route
def _match_domain(text: str) -> str | None:
    lowered = text.lower()
    for m in rt().registry.all():
        words = [m.descriptor.domain_id, m.descriptor.display_name.lower()] + m.descriptor.offline_keywords
        if any(re.search(rf"\b{re.escape(w)}\b", lowered) for w in words):
            return m.descriptor.domain_id
    return None


async def route(state: GraphState) -> dict[str, Any]:
    ctx = _ctx(state)
    tasks: list[Task] = [dict(t) for t in (state.get("tasks") or [])]  # type: ignore[misc]
    out: list[dict] = []
    registry = rt().registry
    for t in tasks:
        if t.get("stage") not in ("COLLECTING", "MANAGE"):
            continue
        if t.get("domain") is None:
            guess = _match_domain(t["raw_fields"].pop("domain", ""))
            if guess is None:
                if t.get("stage") == "MANAGE":
                    continue  # manage can find the booking without a domain
                t["missing"], t["pending_field"] = ["domain"], "domain"
                continue
            t["domain"] = guess
        module = registry.get(t["domain"])
        action = Action(t["action"])
        if action not in module.descriptor.supported_actions:
            out.append(M.text(f"{module.descriptor.display_name}: I can't do that yet."))
            t["stage"] = "DONE"
            continue
        if action in MANAGE_ACTIONS:
            t["stage"] = "MANAGE"
            continue
        res = module.normalize(action, t["raw_fields"], ctx)
        t["inputs"], t["missing"], t["errors"] = res.inputs, res.missing, res.errors
        if res.errors or res.missing:
            order = [f.name for f in module.descriptor.fields]
            needed = sorted(set(res.errors) | set(res.missing), key=lambda n: order.index(n) if n in order else 99)
            t["pending_field"] = needed[0]
            for f in res.errors:  # drop invalid raw values so the next answer replaces them
                t["raw_fields"].pop(f, None)
        else:
            t["pending_field"] = None
            t["stage"] = "DISCOVER"
    return {"tasks": tasks, "outbound": state.get("outbound", []) + out}


# ------------------------------------------------------------------ discover
async def discover(state: GraphState) -> dict[str, Any]:
    ctx = _ctx(state)
    tasks: list[Task] = [dict(t) for t in (state.get("tasks") or [])]  # type: ignore[misc]
    todo = [t for t in tasks if t.get("stage") == "DISCOVER"]
    if not todo:
        return {}
    engine = rt().engine

    async def run(t: Task):
        return await engine.discover(ctx, t["domain"], t["inputs"], state["conversation_id"], t.get("booking_id"),
                                     t.get("group_id"))

    results = await asyncio.gather(*(run(t) for t in todo))  # independent discovery in parallel
    out: list[dict] = []
    for t, (booking, msgs) in zip(todo, results):
        t["booking_id"] = str(booking["id"])
        t["stage"] = "OPTIONS" if booking["status"] == "OPTIONS_PRESENTED" else "COLLECTING"
        out.extend(msgs)
    return {"tasks": tasks, "outbound": state.get("outbound", []) + out}


# -------------------------------------------------------------------- manage
async def manage(state: GraphState) -> dict[str, Any]:
    ctx = _ctx(state)
    tasks: list[Task] = [dict(t) for t in (state.get("tasks") or [])]  # type: ignore[misc]
    todo = [t for t in tasks if t.get("stage") == "MANAGE"]
    if not todo:
        return {}
    engine = rt().engine
    out: list[dict] = []
    for t in todo:
        action = Action(t["action"])
        booking = await engine.find_target(ctx, t.get("domain"), t.get("target_booking_id"), t.get("booking_reference"))
        if booking is None:
            what = rt().registry.get(t["domain"]).descriptor.display_name.lower() if t.get("domain") else ""
            out.append(M.text(f"I could not find a confirmed {what} booking of yours to "
                              f"{action.value.split('_')[0].lower()}."))
            t["stage"] = "DONE"
            continue
        t["domain"], t["target_booking_id"] = booking["domain_id"], str(booking["id"])
        needed, msgs = await engine.manage(ctx, action, booking, t.get("raw_fields", {}))
        out.extend(msgs)
        if needed:
            t["pending_field"] = needed
            t["raw_fields"].pop(needed, None)
        else:
            t["pending_field"] = None
            t["stage"] = "DONE"
    return {"tasks": tasks, "outbound": state.get("outbound", []) + out}


# ------------------------------------------------------------------- clarify
async def clarify(state: GraphState) -> dict[str, Any]:
    tasks = state.get("tasks") or []
    asking = [t for t in tasks if t.get("stage") == "COLLECTING" and t.get("pending_field")]
    if not asking:
        return {}
    registry = rt().registry
    offline = state.get("parser_used") != "claude"
    out: list[dict] = []
    for t in asking:
        if t.get("domain") is None:
            out.append(M.text(f"What would you like to book: {_domains_text()}?"))
            continue
        d = registry.get(t["domain"]).descriptor
        prefix = f"{d.display_name}: " if len(asking) > 1 else ""
        errors = t.get("errors") or {}
        if offline:  # one simple question at a time
            f = t["pending_field"]
            out.append(M.text(prefix + (errors.get(f) or d.field(f).prompt)))
        else:
            parts = [errors[f] for f in errors]
            missing = [d.field(f).label.lower() for f in t.get("missing", [])]
            if missing:
                parts.append("Please tell me the " + ", ".join(missing[:-1]) +
                             (" and " if len(missing) > 1 else "") + missing[-1] + ".")
            out.append(M.text(prefix + " ".join(parts)))
    return {"outbound": state.get("outbound", []) + out}


# -------------------------------------------------------------- UI events
def _task_for_booking(tasks: list[Task], booking_id: str) -> Task | None:
    return next((t for t in tasks if t.get("booking_id") == booking_id or t.get("target_booking_id") == booking_id), None)


async def select(state: GraphState) -> dict[str, Any]:
    ev, ctx = state["event"], _ctx(state)
    msgs = await rt().engine.select_option(ctx, ev["booking_id"], ev["option_set_id"], ev["option_id"])
    tasks = [dict(t) for t in (state.get("tasks") or [])]
    t = _task_for_booking(tasks, ev["booking_id"])  # type: ignore[arg-type]
    if t is not None and any(m["type"] == "confirmation" for m in msgs):
        t["stage"] = "CONFIRMING"
    return {"tasks": tasks, "outbound": state.get("outbound", []) + msgs}


async def approve(state: GraphState) -> dict[str, Any]:
    ev, ctx = state["event"], _ctx(state)
    msgs = await rt().engine.execute(ctx, ev["confirmation_id"])
    tasks = [dict(t) for t in (state.get("tasks") or [])]
    if ev.get("booking_id"):
        t = _task_for_booking(tasks, ev["booking_id"])  # type: ignore[arg-type]
        if t is not None:
            t["stage"] = "DONE" if not any(m["type"] in ("options", "confirmation") for m in msgs) else t["stage"]
    return {"tasks": tasks, "outbound": state.get("outbound", []) + msgs}


async def reject(state: GraphState) -> dict[str, Any]:
    ev, ctx = state["event"], _ctx(state)
    msgs = await rt().engine.reject_confirmation(ctx, ev["confirmation_id"])
    return {"outbound": state.get("outbound", []) + msgs}


async def booking_action(state: GraphState) -> dict[str, Any]:
    ev = state["event"]
    tasks: list[Task] = [dict(t) for t in (state.get("tasks") or [])]  # type: ignore[misc]
    t = _new_task(None, Action(ev["action"]), ev.get("fields") or {}, None, None)
    t["target_booking_id"] = ev["booking_id"]
    tasks.append(t)
    return {"tasks": tasks[-MAX_TASKS_KEPT:]}


def route_event(state: GraphState) -> str:
    return {"message": "understand", "selection": "select", "approval": "approve", "rejection": "reject",
            "booking_action": "booking_action"}[state["event"]["type"]]
