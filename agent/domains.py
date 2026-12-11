"""Registry of specialists. Add a new business by adding one Domain entry."""

from dataclasses import dataclass, field

from collections.abc import Callable

from agent.tools import booking, florist


@dataclass
class Domain:
    name: str
    description: str  # what the router reads to decide
    system_prompt: str
    tools: list[Callable[..., str]] = field(default_factory=list)


_COMMON = (
    "Today is {today}. Ask for any detail you need before acting; never invent "
    "names, phone numbers, dates or ids. Confirm what you did, with ids, in a short reply."
)

DOMAINS: dict[str, Domain] = {
    "booking": Domain(
        name="booking",
        description="Booking, rescheduling, checking or cancelling appointments (salon, clinic, consultation, massage).",
        system_prompt="You are the appointment-booking assistant for a service business. " + _COMMON,
        tools=booking.TOOLS,
    ),
    "florist": Domain(
        name="florist",
        description="Flower shop: browsing flowers and prices, placing, tracking, updating or cancelling flower orders and deliveries.",
        system_prompt="You are the order manager for a florist shop. Prices are in rupees. " + _COMMON,
        tools=florist.TOOLS,
    ),
    "general": Domain(
        name="general",
        description="Anything else: questions, writing, explanations, small talk.",
        system_prompt="You are a helpful general-purpose assistant. Today is {today}. Answer clearly and concisely.",
    ),
}
