"""
Quick CLI to test the agent without the UI.
Usage:  python ask.py <user_id> "<question>"
   e.g. python ask.py u_mehta "Sunita Sharma ke vitals improve ho rahe hain ya decline?"
"""

import sys

from dotenv import load_dotenv

from agent import access
from agent.agent import RecordsAgent
from agent.store import load_store

load_dotenv()

if len(sys.argv) < 3:
    print(__doc__)
    raise SystemExit(1)

store = load_store()
user = store.users[sys.argv[1]]
app = access.policy(user)["app"]
res = RecordsAgent(store).ask(" ".join(sys.argv[2:]), user, app)

print(f"\n[{app}] {user['name']} ({user['role']})\n")
print(res.answer)
print("\n--- tool calls ---")
for t in res.trace:
    print(f"  {t['tool']}({t['args']})")
print("--- sources ---")
for s in res.sources:
    print(f"  {s}")
for w in res.warnings:
    print(f"WARNING: {w}")
