"""Florist domain: mock API + tools."""
from claude_agent_sdk import tool
from app import store
from app.domains.common import ok

CATALOG = {"red rose": 40, "white lily": 10, "tulip": 0, "pink rose": 30, "sunflower": 25}  # stock


@tool("florist_search_products", "Search flower stock. Returns available flowers and stock counts.", {"flower": str})
async def search_products(args):
    f = args["flower"].lower().rstrip("s")
    stock = CATALOG.get(f)
    alts = {k: v for k, v in CATALOG.items() if v > 0 and k != f}
    return ok({"flower": f, "in_stock": stock or 0, "alternatives": alts})


@tool("florist_place_order", "Place a florist order. ONLY call after the user explicitly confirmed all details.",
      {"flower": str, "quantity": int, "delivery_date": str, "address": str, "user_confirmed": bool})
async def place_order(args):
    if not args["user_confirmed"]:
        return ok({"error": "User has not confirmed. Ask for confirmation first."})
    f = args["flower"].lower().rstrip("s")
    if CATALOG.get(f, 0) < args["quantity"]:
        return ok({"error": "out_of_stock", "alternatives": {k: v for k, v in CATALOG.items() if v >= args["quantity"]}})
    details = {k: args[k] for k in ("quantity", "delivery_date", "address")} | {"flower": f}
    booking, created = store.create("florist", details)
    return ok({"booking": booking, "duplicate": not created})


@tool("florist_update_order", "Change delivery address or date of an existing florist order.",
      {"booking_id": str, "address": str, "delivery_date": str})
async def update_order(args):
    changes = {k: args[k] for k in ("address", "delivery_date") if args.get(k)}
    return ok(store.update(args["booking_id"], changes) or {"error": "not_found"})


TOOLS = [search_products, place_order, update_order]
