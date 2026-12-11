"""Chat with an agent in the terminal: python -m booking_agents.cli clinic"""
from __future__ import annotations

import sys
import uuid

from .registry import load_agents


def main() -> None:
    agents = load_agents()
    name = sys.argv[1] if len(sys.argv) > 1 else "clinic"
    if name not in agents:
        sys.exit(f"Choose one of: {', '.join(agents)}")
    agent, session = agents[name], f"cli:{uuid.uuid4().hex[:8]}"
    print(f"Chatting with {agent.business.name}. Type 'quit' to exit.\n")
    while True:
        try:
            text = input("You: ").strip()
        except (EOFError, KeyboardInterrupt):
            break
        if text.lower() in {"quit", "exit"}:
            break
        if text:
            print(f"\nAgent: {agent.chat(session, text)}\n")


if __name__ == "__main__":
    main()
