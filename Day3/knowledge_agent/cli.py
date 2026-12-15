"""
Command-line chat for the Knowledge Agent.

Run:  python3 cli.py                 (choose a user from a list)
      python3 cli.py dr_mehta        (log in directly as a user)
"""

import sys
import urllib.error

import agent
from domains import DOMAINS

ICON = {"answered": "✅", "not_available": "🚫", "refused": "⛔"}


def choose_user():
    ids = list(agent.USERS)
    print("Choose a user:")
    for n, uid in enumerate(ids, 1):
        u = agent.USERS[uid]
        print(f"  {n}. {u['name']:<36} [{u['domain'].upper()}] sees: "
              f"{', '.join(u['subjects'])} | clearance: {u['clearance']}")
    while True:
        choice = input("Number: ").strip()
        if choice.isdigit() and 1 <= int(choice) <= len(ids):
            return ids[int(choice) - 1]


def show(result):
    print(f"\n{ICON[result['status']]} {result['status'].upper()}")
    print(result["answer"])
    if result["sources"]:
        print("\nSources:")
        for s in result["sources"]:
            print(f"  - {s['doc_id']} | {s['type']} | {s['date']} | {s['title']}")
    fired = [g for g in result["guardrails"] if g["result"] == "fired"]
    if fired:
        print("\nGuardrails fired:")
        for g in fired:
            print(f"  ⚠ [{g['stage']}] {g['name']}: {g['detail'][:160]}")
    print()


def main():
    user_id = sys.argv[1] if len(sys.argv) > 1 else choose_user()
    if user_id not in agent.USERS:
        sys.exit(f"Unknown user '{user_id}'. Users: {', '.join(agent.USERS)}")
    user = agent.USERS[user_id]
    cfg = DOMAINS[user["domain"]]

    print("=" * 70)
    print(f" 🔎 {cfg['name']}")
    print(f" Logged in as: {user['name']}")
    print("=" * 70)
    print("Example questions:")
    for e in cfg["examples"]:
        print(f"  • {e}")
    print("Type 'exit' to quit.\n")

    while True:
        try:
            question = input("You: ").strip()
        except (EOFError, KeyboardInterrupt):
            break
        if question.lower() in ("exit", "quit"):
            break
        if not question:
            continue
        try:
            show(agent.ask(user_id, question))
        except (urllib.error.URLError, TimeoutError, ValueError, RuntimeError) as error:
            print(f"Error: {error}\n")
    print("Bye!")


if __name__ == "__main__":
    main()
