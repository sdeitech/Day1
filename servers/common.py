"""Storage shared by the MCP servers: one JSON file per server, e.g. data/medical.json."""
import json
from pathlib import Path

DATA_DIR = Path(__file__).resolve().parent.parent / "data"


class Store:
    def __init__(self, name: str, id_prefix: str):
        self.path = DATA_DIR / f"{name}.json"
        self.prefix = id_prefix

    def _load(self) -> dict:
        if not self.path.exists():
            return {"next_number": 1, "records": []}
        return json.loads(self.path.read_text(encoding="utf-8"))

    def add(self, fields: dict) -> dict:
        """Save a new record with an id like MED-0001."""
        db = self._load()
        record = {"id": f"{self.prefix}-{db['next_number']:04d}", **fields}
        db["next_number"] += 1
        db["records"].append(record)
        self.path.parent.mkdir(exist_ok=True)
        self.path.write_text(json.dumps(db, indent=2, ensure_ascii=False), encoding="utf-8")
        return record

    def all(self) -> list[dict]:
        return self._load()["records"]
