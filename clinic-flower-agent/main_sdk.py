"""Interactive chat on the Claude Agent SDK runtime. Uses your Claude Code login, no API key needed.

    python main_sdk.py            # chat
    python main_sdk.py --demo     # start with the dermatologist + flowers example
"""

from __future__ import annotations

import argparse
import asyncio
import json
import sys

from agent import build_services, get_settings
from agent.sdk_runtime import SDKClinicFlowerAgent
from main import BOLD, DEMO_PROMPT, RESET, console_approver, make_events


async def amain() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--quiet", action="store_true", help="hide tool calls")
    parser.add_argument("--demo", action="store_true", help="run the sample multi-task request first")
    args = parser.parse_args()

    settings = get_settings()
    services = build_services(settings)
    pending = [DEMO_PROMPT] if args.demo else []
    print(f"{BOLD}Clinic & Flourish assistant{RESET} (Claude Agent SDK, mock providers). "
          "Commands: /prefs /quit")

    async with SDKClinicFlowerAgent(settings, services, console_approver, events=make_events(not args.quiet),
                                    model=settings.model) as agent:
        while True:
            if pending:
                user = pending.pop(0)
                print(f"\n{BOLD}you>{RESET} {user}")
            else:
                try:
                    user = (await asyncio.to_thread(input, f"\n{BOLD}you>{RESET} ")).strip()
                except (EOFError, KeyboardInterrupt):
                    return 0
            if not user:
                continue
            if user in {"/quit", "/exit"}:
                return 0
            if user == "/prefs":
                print(json.dumps(services.common.get_user_preferences(settings.user_id), indent=2))
                continue
            result = await agent.chat(user)
            print(f"\n{BOLD}assistant>{RESET} {result.text}")


if __name__ == "__main__":
    sys.exit(asyncio.run(amain()))
