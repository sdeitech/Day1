#!/usr/bin/env python3
"""Executable entry point for the generic interactive booking agent.

Select a use case with `--domain {clinic,hotel,florist,food}` or the
BOOKING_AGENT_DOMAIN env var; defaults to clinic. Pass `--no-llm` to
run the deterministic, LLM-free rule-based wizard instead of the
LLM-backed agent — no API key needed, zero cost, fully offline, at the
cost of free-text understanding and multilingual replies (see
docs/Architecture_Design.md and docs/Known_Limitations.md).
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent / "src"))

from booking_agent.config import load_settings
from booking_agent.core.agent import Agent
from booking_agent.core.rule_based_agent import RuleBasedAgent
from booking_agent.domains import DOMAINS, get_domain


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Interactive booking agent")
    parser.add_argument(
        "--domain",
        choices=sorted(DOMAINS),
        default=None,
        help="Which use case to run (default: BOOKING_AGENT_DOMAIN env var, else 'clinic')",
    )
    parser.add_argument(
        "--no-llm",
        action="store_true",
        help="Run the deterministic, LLM-free rule-based wizard instead (no API key needed)",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv if argv is not None else sys.argv[1:])
    settings = load_settings()
    domain_key = args.domain or settings.domain

    try:
        domain = get_domain(domain_key)
    except ValueError as exc:
        print(f"Startup error: {exc}")
        return 1

    print(f"{domain.label} — type 'exit' to quit.\n")

    if args.no_llm:
        if not domain.rule_based_fields:
            print(f"Startup error: domain {domain.key!r} does not support --no-llm mode.")
            return 1
        print("(Running in --no-llm rule-based mode: no API key needed, no free-text understanding.)")
        agent = RuleBasedAgent(domain)
    else:
        try:
            agent = Agent(domain, settings=settings)
        except RuntimeError as exc:
            print(f"Startup error: {exc}")
            return 1

    print(f"Agent: {domain.greeting}")
    while True:
        try:
            user_text = input("You: ").strip()
        except (EOFError, KeyboardInterrupt):
            print("\nAgent: Goodbye.")
            return 0
        if not user_text:
            continue
        if user_text.lower() in {"exit", "quit"}:
            print("Agent: Goodbye.")
            return 0
        try:
            reply = agent.handle_message(user_text)
        except Exception as exc:  # noqa: BLE001 - top-level runtime boundary
            print(f"Agent: Sorry, something went wrong processing that: {exc}")
            continue
        print(f"Agent: {reply}")


if __name__ == "__main__":
    raise SystemExit(main())
