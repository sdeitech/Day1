"""Persistent booking store (SQLite for basic level; swap for PostgreSQL later)."""
import hashlib, json, sqlite3, uuid
from pathlib import Path

DB = Path(__file__).parent.parent / "bookings.db"


def conn():
    c = sqlite3.connect(DB)
    c.execute("""CREATE TABLE IF NOT EXISTS bookings(
        id TEXT PRIMARY KEY, idem_key TEXT UNIQUE, domain TEXT,
        status TEXT, details TEXT)""")
    c.execute("CREATE TABLE IF NOT EXISTS audit(ts DEFAULT CURRENT_TIMESTAMP, booking_id TEXT, event TEXT)")
    return c


def idem_key(domain: str, details: dict) -> str:
    return hashlib.sha256((domain + json.dumps(details, sort_keys=True)).encode()).hexdigest()


def create(domain: str, details: dict) -> tuple[dict, bool]:
    """Returns (booking, created). Same request twice -> same booking, created=False."""
    key = idem_key(domain, details)
    with conn() as c:
        row = c.execute("SELECT id,status FROM bookings WHERE idem_key=?", (key,)).fetchone()
        if row:
            return {"id": row[0], "status": row[1], "domain": domain, **details}, False
        bid = f"{domain[:3].upper()}-{uuid.uuid4().hex[:8]}"
        c.execute("INSERT INTO bookings VALUES(?,?,?,?,?)", (bid, key, domain, "confirmed", json.dumps(details)))
        c.execute("INSERT INTO audit(booking_id,event) VALUES(?,?)", (bid, "created"))
    return {"id": bid, "status": "confirmed", "domain": domain, **details}, True


def get(bid: str) -> dict | None:
    with conn() as c:
        row = c.execute("SELECT id,domain,status,details FROM bookings WHERE id=?", (bid,)).fetchone()
    return {"id": row[0], "domain": row[1], "status": row[2], **json.loads(row[3])} if row else None


def update(bid: str, changes: dict) -> dict | None:
    b = get(bid)
    if not b:
        return None
    details = {k: v for k, v in b.items() if k not in ("id", "domain", "status")} | changes
    with conn() as c:
        c.execute("UPDATE bookings SET details=?, idem_key=? WHERE id=?",
                  (json.dumps(details), idem_key(b["domain"], details), bid))
        c.execute("INSERT INTO audit(booking_id,event) VALUES(?,?)", (bid, f"updated {list(changes)}"))
    return get(bid)
