"""Command-line chat for the clinic appointment agent.

Usage:
    .venv/bin/python main.py                 # chat in the terminal (needs ANTHROPIC_API_KEY)
    .venv/bin/python main.py --mock          # terminal chat, offline scripted mode, no API key
    .venv/bin/python main.py --web           # web UI at http://localhost:8000
    .venv/bin/python main.py --web --mock    # web UI, offline scripted mode
    .venv/bin/python main.py --init-db       # create + seed the database only
"""

from __future__ import annotations

import argparse
import logging
import os
import sys
from dataclasses import replace
from typing import Any

from clinic_agent.audit import AuditLog, get_audit_logger
from clinic_agent.config import PROJECT_ROOT, settings
from clinic_agent.db import connect, init_db
from clinic_agent.mock_client import MockClaudeClient
from clinic_agent.services import ClinicService

EXIT_WORDS = {"exit", "quit", "bye", "q"}


def cli_confirm(title: str, details: dict[str, Any]) -> bool:
    """Human-in-the-loop gate: the patient must type 'yes' to approve any change."""
    print(f"\n  ┌─ Please confirm: {title}")
    for key, value in details.items():
        print(f"  │  {key}: {value}")
    try:
        answer = input("  └─ Confirm? (yes/no): ").strip().lower()
    except (EOFError, KeyboardInterrupt):
        return False
    return answer in {"y", "yes"}


def has_credentials() -> bool:
    return bool(os.getenv("ANTHROPIC_API_KEY") or os.getenv("ANTHROPIC_AUTH_TOKEN"))


def main() -> int:
    parser = argparse.ArgumentParser(description=f"{settings.clinic_name} appointment assistant")
    parser.add_argument("--init-db", action="store_true", help="create and seed the database, then exit")
    parser.add_argument("--mock", action="store_true",
                        help="offline mode: scripted replies, real tools and database, no API key needed")
    parser.add_argument("--web", action="store_true", help="serve the web UI instead of the terminal chat")
    parser.add_argument("--host", default=settings.web_host, help="web UI host (default %(default)s)")
    parser.add_argument("--port", type=int, default=settings.web_port, help="web UI port (default %(default)s)")
    parser.add_argument("--debug", action="store_true", help="verbose logging to stderr")
    args = parser.parse_args()
    mock = args.mock or settings.mock_mode

    logging.basicConfig(level=logging.DEBUG if args.debug else logging.WARNING,
                        format="%(levelname)s %(name)s: %(message)s")

    conn = connect(settings.db_path)
    init_db(conn)
    if args.init_db:
        print(f"Database ready at {settings.db_path}")
        return 0

    if not mock and not has_credentials():
        env_file = PROJECT_ROOT / ".env"
        step = "" if env_file.exists() else f"  - cp {PROJECT_ROOT / '.env.example'} {env_file}\n"
        print("Missing Claude API key.\n" + step +
              "  - Sign in with: ant auth login   (or set ANTHROPIC_API_KEY=... in "
              f"{env_file}; get a key at https://platform.claude.com)\n"
              "  - Run again: .venv/bin/python main.py\n"
              "  - Or try it offline now: .venv/bin/python main.py --mock   (add --web for the browser UI)",
              file=sys.stderr)
        return 2

    from clinic_agent.agent import AgentConfigError, ClinicAgent

    audit = AuditLog(get_audit_logger(settings.audit_log_path))
    # In mock mode, record "mock" as the model in the audit log instead of a model that never ran.
    agent_settings = replace(settings, model="mock") if mock else settings

    if args.web:
        from clinic_agent.web import serve

        def make_agent(confirm, on_event):  # one agent + DB connection per browser conversation
            web_conn = connect(settings.db_path)
            agent = ClinicAgent(ClinicService(web_conn, settings), confirm, settings=agent_settings, audit=audit,
                                client=MockClaudeClient() if mock else None, on_event=on_event)
            return agent, web_conn

        conn.close()
        serve(make_agent, settings, "mock" if mock else "live", args.host, args.port)
        return 0

    service = ClinicService(conn, settings)
    agent = ClinicAgent(service, cli_confirm, settings=agent_settings, audit=audit,
                        client=MockClaudeClient() if mock else None)

    print(f"\n=== {settings.clinic_name} · Appointment Assistant ===")
    if mock:
        print("[MOCK MODE] Scripted replies; tools, rules and database are real. No API calls are made.")
    print(f"For emergencies call {settings.emergency_number}. Type 'exit' to quit.\n")
    print("Assistant: Hello! I can help you book, reschedule or cancel an appointment. How can I help today?\n")

    while True:
        try:
            user = input("You: ").strip()
        except (EOFError, KeyboardInterrupt):
            print("\nGoodbye!")
            break
        if not user:
            continue
        if user.lower() in EXIT_WORDS:
            print("Assistant: Thank you for contacting us. Take care!")
            break
        try:
            reply = agent.respond(user)
        except AgentConfigError as e:
            print(f"\nConfiguration error: {e}", file=sys.stderr)
            return 2
        print(f"\nAssistant: {reply}\n")
    conn.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
