import asyncio, json, os, sys, uuid
from datetime import datetime, timedelta
from claude_agent_sdk import tool, create_sdk_mcp_server, ClaudeAgentOptions, ClaudeSDKClient

# ---- Load the business config (python3 agent.py clinic.json) ----
CONFIG = json.load(open(sys.argv[1] if len(sys.argv) > 1 else "clinic.json"))
DB = "bookings.json"

def load(): return json.load(open(DB)) if os.path.exists(DB) else []
def save(b): json.dump(b, open(DB, "w"), indent=2)
def reply(text): return {"content": [{"type": "text", "text": text}]}

def free_slots(date):
    try:
        t = datetime.strptime(f"{date} {CONFIG['open']}", "%Y-%m-%d %H:%M")
    except ValueError:
        return []
    end = datetime.strptime(f"{date} {CONFIG['close']}", "%Y-%m-%d %H:%M")
    taken = {b["time"] for b in load() if b["date"] == date}
    slots = []
    while t < end:
        if t > datetime.now() and t.strftime("%H:%M") not in taken:
            slots.append(t.strftime("%H:%M"))
        t += timedelta(minutes=CONFIG["slot_minutes"])
    return slots

# ---- Generic tools ----
@tool("list_services", "List services and prices", {})
async def list_services(args):
    return reply(json.dumps(CONFIG["services"]))

@tool("check_availability", "Free slots for a date (YYYY-MM-DD)", {"date": str})
async def check_availability(args):
    return reply(", ".join(free_slots(args["date"])) or "No free slots on that date.")

@tool("create_booking", "Book a slot. Only call after the customer says yes.",
      {"service": str, "date": str, "time": str, "customer": str})
async def create_booking(args):
    if args["service"] not in CONFIG["services"]:
        return reply("Unknown service.")
    if args["time"] not in free_slots(args["date"]):
        return reply("That slot is not free.")
    b = load(); bid = uuid.uuid4().hex[:6]
    b.append({"id": bid, **args}); save(b)
    return reply(f"Booked. Booking ID: {bid}")

@tool("get_booking", "Look up a booking by ID", {"booking_id": str})
async def get_booking(args):
    for x in load():
        if x["id"] == args["booking_id"]: return reply(json.dumps(x))
    return reply("Booking not found.")

@tool("cancel_booking", "Cancel a booking by ID. Only call after the customer says yes.",
      {"booking_id": str})
async def cancel_booking(args):
    b = load(); left = [x for x in b if x["id"] != args["booking_id"]]
    save(left)
    return reply("Cancelled." if len(left) < len(b) else "Booking not found.")

# ---- Agent setup ----
TOOLS = [list_services, check_availability, create_booking, get_booking, cancel_booking]
NAMES = ["list_services", "check_availability", "create_booking", "get_booking", "cancel_booking"]
shop = create_sdk_mcp_server("shop", tools=TOOLS)

PROMPT = (
    f"You are the friendly booking assistant for {CONFIG['name']}. You book {CONFIG['item']}s. "
    f"Today is {datetime.now():%A %Y-%m-%d}. Use dates as YYYY-MM-DD in tools. "
    f"Always collect: {', '.join(CONFIG['collect'])}. "
    "Before booking or cancelling, show a short summary and wait for the customer to say yes. "
    f"{CONFIG.get('rules', '')}"
)

opts = ClaudeAgentOptions(
    system_prompt=PROMPT,
    mcp_servers={"shop": shop},
    allowed_tools=[f"mcp__shop__{n}" for n in NAMES],
)

async def main():
    print(f"{CONFIG['name']} booking assistant. Type 'quit' to stop.")
    async with ClaudeSDKClient(options=opts) as client:
        while True:
            msg = input("You: ")
            if msg.strip().lower() == "quit": break
            await client.query(msg)
            async for m in client.receive_response():
                for block in getattr(m, "content", []) or []:
                    if hasattr(block, "text"):
                        print("Agent:", block.text)

if __name__ == "__main__":
    asyncio.run(main())