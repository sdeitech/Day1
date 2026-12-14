"""Small helpers shared by the MCP servers: a JSON-file store and date parsing."""
import json
from datetime import date, datetime
from pathlib import Path

from mcp.server.mcpserver.exceptions import ToolError  # an "expected" error: its message is sent to the LLM

DATA_DIR = Path(__file__).resolve().parent.parent / "data"


class Store:
    """A tiny JSON-file "database". Each server has its own file, e.g. data/clinic.json."""

    def __init__(self, name: str, id_prefix: str):
        self.path = DATA_DIR / f"{name}.json"
        self.prefix = id_prefix

    def _load(self) -> dict:
        if not self.path.exists():
            return {"next_number": 1, "records": []}
        return json.loads(self.path.read_text(encoding="utf-8"))

    def _save(self, db: dict) -> None:
        self.path.parent.mkdir(exist_ok=True)
        self.path.write_text(json.dumps(db, indent=2, ensure_ascii=False), encoding="utf-8")

    def add(self, fields: dict) -> dict:
        """Save a new record with an id like APT-0001 and status 'confirmed'."""
        db = self._load()
        record = {"id": f"{self.prefix}-{db['next_number']:04d}", "status": "confirmed", **fields}
        db["next_number"] += 1
        db["records"].append(record)
        self._save(db)
        return record

    def get(self, record_id: str) -> dict | None:
        wanted = str(record_id).strip().upper()
        return next((r for r in self._load()["records"] if r["id"] == wanted), None)

    def update(self, record_id: str, **changes) -> dict | None:
        wanted = str(record_id).strip().upper()
        db = self._load()
        for record in db["records"]:
            if record["id"] == wanted:
                record.update(changes)
                self._save(db)
                return record
        return None

    def find(self, **filters) -> list[dict]:
        """Records matching all filters, e.g. find(status="confirmed"). No filters = all."""
        return [r for r in self._load()["records"] if all(r.get(k) == v for k, v in filters.items())]


def parse_date(value: str) -> date:
    """Turn 'YYYY-MM-DD' into a date and reject past dates."""
    try:
        day = datetime.strptime(str(value).strip(), "%Y-%m-%d").date()
    except ValueError:
        raise ToolError(f"Date '{value}' is not in YYYY-MM-DD format.")
    if day < date.today():
        raise ToolError(f"{day.isoformat()} is in the past. Today is {date.today().isoformat()}.")
    return day
