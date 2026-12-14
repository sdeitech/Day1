"""Decision engine: given the active task and the detected intent, decide what kind of turn this is.

Pure functions with no side effects, so every routing rule is easy to read and to test."""
from __future__ import annotations

import re
from enum import Enum

from app.memory.task_state import ExecutionStatus, TaskState

from .intent_detector import IntentResult
from .planner import TaskType

# Executing a booking needs an unambiguous "yes". The LLM's reading alone never triggers it.
CONFIRM_RE = re.compile(
    r"^\s*(yes|y|yeah|yep|sure|ok(ay)?|confirm(ed)?|go ahead|book it|please book( it)?|do it)"
    r"([\s,]+(please|confirm|go ahead|book it|do it))*[\s.!]*$",
    re.I,
)
DECLINE_RE = re.compile(r"^\s*(no|nope|cancel|stop|abort|never\s?mind|don'?t)\b", re.I)


class Decision(str, Enum):
    EXECUTE = "execute"                    # explicit yes to a pending booking
    DECLINE = "decline"                    # explicit no to a pending booking
    CANCEL_TASK = "cancel_task"            # user wants to stop the current task
    ASK_EXPLICIT_YES = "ask_explicit_yes"  # sounds like approval, but not a clear "yes"
    CONTINUE_TASK = "continue_task"        # answers or refines the active task
    SIDE_QUESTION = "side_question"        # unrelated question mid-booking; keep the booking open
    NEW_TASK = "new_task"                  # start something new (replaces any active task)


def decide_before_llm(task: TaskState | None, message: str) -> Decision | None:
    """A plain yes/no to a pending confirmation is handled without calling the LLM."""
    if task and task.status == ExecutionStatus.CONFIRMATION_REQUIRED:
        if CONFIRM_RE.match(message):
            return Decision.EXECUTE
        if DECLINE_RE.match(message):
            return Decision.DECLINE
    return None


def decide(task: TaskState | None, det: IntentResult, new_type: TaskType, message: str) -> Decision:
    if task is None:
        return Decision.NEW_TASK
    if det.user_decision == "cancel":
        return Decision.CANCEL_TASK
    if task.status == ExecutionStatus.CONFIRMATION_REQUIRED and det.user_decision == "confirm":
        return Decision.ASK_EXPLICIT_YES
    if (det.continues_active_task or det.intent == task.intent
            or (task.intent == "booking_unspecified" and new_type.kind == "booking")
            or (task.options and message.strip().isdigit())):
        return Decision.CONTINUE_TASK
    booking_open = task.intent != "booking_unspecified" and task.status in (
        ExecutionStatus.CLARIFICATION_REQUIRED, ExecutionStatus.CONFIRMATION_REQUIRED)
    if booking_open and new_type.kind in ("info", "general", "unavailable"):
        return Decision.SIDE_QUESTION
    return Decision.NEW_TASK
