import json
from claude_agent_sdk import tool
from app import store


def ok(data):
    return {"content": [{"type": "text", "text": json.dumps(data)}]}


@tool("verify_booking", "Verify a booking exists in the system. Always call before telling the user it succeeded.",
      {"booking_id": str})
async def verify_booking(args):
    return ok(store.get(args["booking_id"]) or {"error": "NOT FOUND - booking did not persist"})


TOOLS = [verify_booking]
