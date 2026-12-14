"""Building blocks every domain uses: Tool and Domain."""
from dataclasses import dataclass, field
from datetime import date, datetime
from typing import Any, Callable


@dataclass
class Tool:
    """A Python function the LLM is allowed to call.

    name, description and parameters (a JSON schema) are sent to the model so it
    knows WHEN and HOW to call the tool. `func` is what actually runs.
    """
    name: str
    description: str
    parameters: dict
    func: Callable[..., Any]

    def to_schema(self) -> dict:
        """The format LLM APIs expect in their `tools=[...]` argument."""
        return {
            "type": "function",
            "function": {
                "name": self.name,
                "description": self.description,
                "parameters": self.parameters,
            },
        }


@dataclass
class Domain:
    """One business the agent can work for (clinic, flower shop, ...)."""
    key: str            # short id, e.g. "clinic"
    name: str           # shown in the UI
    icon: str
    welcome: str        # first message shown to the user
    instructions: str   # domain-specific part of the system prompt
    tools: list[Tool] = field(default_factory=list)


def params(required: list[str] | None = None, **properties) -> dict:
    """Shortcut to write a JSON schema: params(["date"], date={"type": "string"})."""
    return {"type": "object", "properties": properties, "required": required or []}


def parse_date(value: str) -> date:
    """Turn 'YYYY-MM-DD' into a date and reject past dates."""
    try:
        day = datetime.strptime(str(value).strip(), "%Y-%m-%d").date()
    except ValueError:
        raise ValueError(f"Date '{value}' is not in YYYY-MM-DD format.")
    if day < date.today():
        raise ValueError(f"{day.isoformat()} is in the past. Today is {date.today().isoformat()}.")
    return day
