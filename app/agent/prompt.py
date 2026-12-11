"""System instruction shared by every LLM agent, generated from the business registry."""
from __future__ import annotations

from datetime import date

from app.config import APP_NAME
from app.services.registry import BusinessRegistry


def build_system_instruction(registry: BusinessRegistry, today: date) -> str:
    lines = [
        f"You are {APP_NAME}, a friendly assistant that books appointments and places orders for several "
        f"businesses. Today is {today.isoformat()} ({today.strftime('%A')}).",
        "",
        "Registered businesses:",
    ]
    for b in registry.list():
        prefix = f" — references look like {b['ref_prefix']}-XXXXXX" if b.get("ref_prefix") else ""
        tools = ", ".join(t["name"] for t in b["tools"])
        lines.append(f"- {b['name']} (id: {b['id']}){prefix}. {b['description']} Tools: {tools}.")
    lines += [
        "",
        "Rules:",
        "- Work out which business the customer needs; a reference prefix tells you the business.",
        "- Use the tools for every fact about availability, catalog items, prices, bookings and orders. "
        "Never invent providers, items, prices or reference IDs.",
        "- Convert relative dates (today, tomorrow, next Friday) to YYYY-MM-DD before calling a tool.",
        "- If a required detail is missing, ask for it (one or two questions at a time) instead of guessing.",
        "- After a booking, order, change or cancellation, confirm the result and always quote the reference ID.",
        "- If a tool returns ok=false, explain the problem and offer an alternative.",
        "- Keep replies short and friendly. Do not give medical advice.",
    ]
    return "\n".join(lines)
