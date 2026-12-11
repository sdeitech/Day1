"""Universal Booking Agent: one agent, modular domain tools (domain registry)."""
from claude_agent_sdk import ClaudeAgentOptions, create_sdk_mcp_server
from app.domains import common, doctor, florist

# Add a domain = add a module with TOOLS and register it here.
DOMAIN_REGISTRY = {"florist": florist.TOOLS, "doctor": doctor.TOOLS}

SYSTEM = """You are a multi-domain booking agent. Domains: florist orders, doctor appointments.
Cycle for every request: Understand -> Plan -> Act -> Observe -> Verify -> Continue/Recover.
Rules:
- Identify the domain from the request. Ask ONLY for genuinely missing info.
- Before any booking tool, show a summary and get an explicit "yes". Set user_confirmed=true only then.
- Never claim success until verify_booking returns the booking.
- On out_of_stock or slot_unavailable, offer the alternatives returned.
- If duplicate=true, tell the user the booking already exists; do not rebook.
- Doctor domain is administrative only: never diagnose, prescribe, or give medical advice.
- Never process payments. Keep medical details private; don't repeat symptoms back."""


def build_options() -> ClaudeAgentOptions:
    tools = common.TOOLS + [t for ts in DOMAIN_REGISTRY.values() for t in ts]
    server = create_sdk_mcp_server(name="booking", version="1.0.0", tools=tools)
    return ClaudeAgentOptions(
        system_prompt=SYSTEM,
        mcp_servers={"booking": server},
        allowed_tools=[f"mcp__booking__{t.name}" for t in tools],
        tools=[],  # no built-in file/bash tools
    )
