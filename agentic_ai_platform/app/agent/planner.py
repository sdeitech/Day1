"""Planning engine.

Holds the catalog of supported tasks (what information each needs and which tools serve it),
merges extracted details into the task, finds what is missing, and decides the next step.
The order collect -> search -> choose -> confirm -> execute is enforced here in code, so the
LLM cannot skip a step. Adding a module (hotels, flights...) means adding a TaskType below."""
from __future__ import annotations

from dataclasses import dataclass, field
from enum import Enum
from typing import Callable, Literal

from app.memory.task_state import TaskState
from app.validators.request_validator import FieldValidationError, validate_value


@dataclass(frozen=True)
class FieldSpec:
    name: str
    type: str          # see validators.request_validator.validate_value
    description: str
    question: str      # asked when the field is missing
    required: bool = True
    phase: Literal["search", "book"] = "search"


@dataclass
class TaskType:
    intent: str
    description: str
    kind: Literal["info", "booking", "clarify", "general", "unavailable"]
    label: str = ""
    fields: list[FieldSpec] = field(default_factory=list)
    # info tasks: one tool answers the question
    info_tool: str | None = None
    info_params: Callable[[dict], dict] | None = None
    # booking tasks: search for options, then book the chosen one
    search_tool: str | None = None
    book_tool: str | None = None
    search_params: Callable[[dict], dict] | None = None
    book_params: Callable[[dict, dict], dict] | None = None
    format_option: Callable[[dict], str] | None = None
    summarize: Callable[[dict, dict], str] | None = None

    def field(self, name: str) -> FieldSpec | None:
        return next((f for f in self.fields if f.name == name), None)

    def missing(self, collected: dict, phase: str | None = None) -> list[FieldSpec]:
        return [f for f in self.fields if f.required and f.name not in collected and (phase is None or f.phase == phase)]


class TaskCatalog:
    def __init__(self, types: list[TaskType]):
        self._types = {t.intent: t for t in types}

    def get(self, intent: str) -> TaskType | None:
        return self._types.get(intent)

    def all(self) -> list[TaskType]:
        return list(self._types.values())

    def booking_labels(self) -> list[str]:
        return [t.label for t in self._types.values() if t.kind == "booking"]

    def for_prompt(self) -> list[dict]:
        return [{"intent": t.intent, "description": t.description,
                 "fields": [{"name": f.name, "type": f.type, "description": f.description} for f in t.fields]}
                for t in self._types.values()]


# ---------------------------------------------------------------- the supported tasks

def _restaurant_summary(c: dict, o: dict) -> str:
    t = c["time"] if c["time"] in o["available_times"] else o["available_times"][0]
    return f"a table for {c['party_size']} at {o['name']} on {c['date']} at {t}, under the name {c['contact_name']}"


def _clinic_summary(c: dict, o: dict) -> str:
    t = c.get("time") if c.get("time") in o["available_times"] else o["available_times"][0]
    return f"an appointment with {o['doctor']} ({o['specialty']}) at {o['clinic']} on {c['date']} at {t}, for {c['patient_name']}"


def default_catalog() -> TaskCatalog:
    return TaskCatalog([
        TaskType(
            intent="weather_information", kind="info", label="weather",
            description="Current weather or today's forecast for a place.",
            fields=[FieldSpec("location", "string", "City or place name", "Which city or place should I check the weather for?")],
            info_tool="weather_current",
            info_params=lambda c: {"location": c["location"]},
        ),
        TaskType(
            intent="currency_exchange", kind="info", label="exchange rates",
            description="Exchange rate between two currencies, optionally converting an amount.",
            fields=[
                FieldSpec("base", "currency", "ISO code of the currency converting FROM", "Which currency are you converting from?"),
                FieldSpec("target", "currency", "ISO code of the currency converting TO", "Which currency should I convert to?"),
                FieldSpec("amount", "amount", "Amount to convert, if given", "", required=False),
            ],
            info_tool="currency_exchange_rate",
            info_params=lambda c: {"base": c["base"], "target": c["target"], "amount": c.get("amount", 1.0)},
        ),
        TaskType(
            intent="news_information", kind="info", label="news",
            description="Latest news or current events, either top headlines or news about a topic.",
            fields=[
                FieldSpec("topic", "string", "News topic or keywords, if the user named one", "", required=False),
                FieldSpec("country", "country", "2-letter country code for top headlines, if mentioned", "", required=False),
            ],
            info_tool="news_latest",
            info_params=lambda c: {"topic": c.get("topic"), "country": c.get("country")},
        ),
        TaskType(
            intent="restaurant_booking", kind="booking", label="a restaurant table",
            description="Find a restaurant and reserve a table.",
            fields=[
                FieldSpec("city", "string", "City or area", "Which city or area would you prefer?"),
                FieldSpec("date", "date", "Reservation date (YYYY-MM-DD)", "Which date would you like the table for?"),
                FieldSpec("time", "time", "Reservation time (HH:MM 24h)", "What time would you prefer?"),
                FieldSpec("party_size", "party_size", "Number of people", "How many people will be joining?"),
                FieldSpec("cuisine", "string", "Preferred cuisine, if mentioned", "", required=False),
                FieldSpec("contact_name", "string", "Name for the reservation", "What name should the reservation be under?", phase="book"),
            ],
            search_tool="restaurant_search", book_tool="restaurant_book",
            search_params=lambda c: {k: c.get(k) for k in ("city", "date", "time", "party_size", "cuisine")},
            book_params=lambda c, o: {"option": o, "date": c["date"], "time": c["time"],
                                      "party_size": c["party_size"], "contact_name": c["contact_name"]},
            format_option=lambda o: f"{o['name']} — {o['cuisine']}, rated {o['rating']}, available at {', '.join(o['available_times'])}",
            summarize=_restaurant_summary,
        ),
        TaskType(
            intent="clinic_appointment", kind="booking", label="a clinic or doctor appointment",
            description="Find a doctor or clinic by specialty and book an appointment slot.",
            fields=[
                FieldSpec("specialty", "string", "Medical specialty or type of doctor", "What kind of doctor or specialty do you need?"),
                FieldSpec("city", "string", "City or area", "Which city or area should I search in?"),
                FieldSpec("date", "date", "Preferred appointment date (YYYY-MM-DD)", "Which date would you like the appointment on?"),
                FieldSpec("time", "time", "Preferred time (HH:MM 24h), if given", "", required=False),
                FieldSpec("patient_name", "string", "Patient's full name", "What is the patient's full name for the appointment?", phase="book"),
            ],
            search_tool="clinic_search", book_tool="clinic_book",
            search_params=lambda c: {k: c.get(k) for k in ("city", "specialty", "date")},
            book_params=lambda c, o: {"option": o, "date": c["date"], "patient_name": c["patient_name"], "time": c.get("time")},
            format_option=lambda o: f"{o['doctor']} ({o['specialty']}) at {o['clinic']} — slots {', '.join(o['available_times'])}",
            summarize=_clinic_summary,
        ),
        TaskType(
            intent="booking_unspecified", kind="clarify",
            description="The user wants to book, reserve or schedule something but has not said what.",
            fields=[FieldSpec("date", "date", "Date mentioned, if any", "", required=False)],
        ),
        # Recognised now, built in Phase 6: the agent says so instead of guessing.
        TaskType(intent="hotel_booking", kind="unavailable", label="hotel booking",
                 description="Find or book a hotel or other accommodation."),
        TaskType(intent="travel_booking", kind="unavailable", label="flight and travel booking",
                 description="Search or book flights, trains, buses or travel plans."),
        TaskType(intent="shopping", kind="unavailable", label="shopping and product orders",
                 description="Search for products, compare prices or place orders."),
        TaskType(
            intent="general_question", kind="general",
            description="Anything else: general questions, explanations, writing, coding, math, advice, or chit-chat.",
        ),
    ])


# ---------------------------------------------------------------- planning steps

class Step(str, Enum):
    ASK_FIELD = "ask_field"
    RUN_INFO_TOOL = "run_info_tool"
    SEARCH_OPTIONS = "search_options"
    ASK_SELECTION = "ask_selection"
    REQUEST_CONFIRMATION = "request_confirmation"


def merge_entities(task: TaskState, task_type: TaskType, entities, tz: str) -> None:
    """Validate the LLM's extracted values and store the good ones. If a search detail changes
    after options were shown (e.g. a new time), the old options are dropped and we search again."""
    search_changed = False
    for ent in entities:
        spec = task_type.field(ent.name)
        if spec is None:
            continue  # ignore anything not in the catalog
        try:
            value = validate_value(spec.type, ent.value, tz)
        except FieldValidationError as e:
            task.field_errors[spec.name] = str(e)
            continue
        task.field_errors.pop(spec.name, None)
        if task.collected.get(spec.name) != value:
            search_changed |= spec.phase == "search" and spec.name in task.collected
            task.collected[spec.name] = value
    if search_changed and task.options:
        task.options, task.selected_option = [], None


def select_option(task: TaskState, option_id: str | None, message: str) -> None:
    chosen = next((o for o in task.options if o["option_id"] == option_id), None) if option_id else None
    if chosen is None and message.strip().isdigit():  # "2" picks the second option
        idx = int(message.strip()) - 1
        if 0 <= idx < len(task.options):
            chosen = task.options[idx]
    if chosen:
        task.selected_option = chosen


def next_step(task: TaskState, task_type: TaskType) -> tuple[Step, FieldSpec | None]:
    missing = task_type.missing(task.collected, "search")
    if missing:
        return Step.ASK_FIELD, missing[0]
    if task_type.kind == "info":
        return Step.RUN_INFO_TOOL, None
    if not task.options:
        return Step.SEARCH_OPTIONS, None
    if not task.selected_option:
        return Step.ASK_SELECTION, None
    missing = task_type.missing(task.collected, "book")
    if missing:
        return Step.ASK_FIELD, missing[0]
    return Step.REQUEST_CONFIRMATION, None
