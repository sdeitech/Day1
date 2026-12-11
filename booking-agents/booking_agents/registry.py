"""Builds one agent per JSON file in the config folder, and hot-reloads them.

Each file's "type" picks the engine:
  "appointments"  time-slot bookings (clinic, salon, restaurant tables, tutor, ...)
  "orders"        catalog orders with delivery or pickup (florist, bakery, food, ...)
"key" is the business's URL id. Add, edit or delete a file (by hand or with the
/setup wizard) and every server process picks it up on the next request.
"""
from __future__ import annotations

import json
import os
import re
import tempfile
import threading
from pathlib import Path

from .agent import BookingAgent
from .businesses import appointments, orders
from .providers import get_provider
from .store import Store

ROOT = Path(__file__).resolve().parent.parent
CONFIG_DIR = Path(os.environ.get("BOOKING_CONFIG_DIR", ROOT / "config"))
TEMPLATE_DIR = ROOT / "templates"
BUILDERS = {"appointments": appointments.build, "orders": orders.build}
KEY_RE = re.compile(r"^[a-z0-9][a-z0-9-]{1,39}$")


def validate_config(cfg: dict) -> None:
    """Raise ValueError with a readable message if a config can't be used."""
    if cfg.get("type") not in BUILDERS:
        raise ValueError(f"'type' must be one of: {', '.join(BUILDERS)}")
    if not KEY_RE.match(str(cfg.get("key", ""))):
        raise ValueError("'key' must be 2-40 lowercase letters, digits or dashes, e.g. 'my-salon'")
    if not str(cfg.get("name", "")).strip():
        raise ValueError("'name' is required")
    if cfg["type"] == "appointments":
        if not cfg.get("resources"):
            raise ValueError("'resources' needs at least one bookable item (doctor, stylist, table area...)")
        for r in cfg["resources"]:
            for f in ("id", "name", "schedule"):
                if f not in r:
                    raise ValueError(f"each resource needs '{f}'")
            for day, ranges in r["schedule"].items():
                if day not in appointments.DAYS:
                    raise ValueError(f"schedule day '{day}' must be one of {appointments.DAYS}")
                for rng in ranges:
                    if not (isinstance(rng, list) and len(rng) == 2 and all(re.match(r"^\d\d:\d\d$", x) for x in rng)):
                        raise ValueError(f"schedule ranges must look like [\"10:00\", \"13:00\"], got {rng!r}")
    else:
        if not cfg.get("products"):
            raise ValueError("'products' needs at least one item with id, name and price")
        for p in cfg["products"] + cfg.get("add_ons", []):
            if not {"id", "name", "price"} <= set(p) or not isinstance(p["price"], (int, float)):
                raise ValueError("each product needs 'id', 'name' and a numeric 'price'")
        if not (cfg.get("time_slots") or cfg.get("delivery_slots")):
            raise ValueError("'time_slots' is required, e.g. [\"10:00-13:00\", \"13:00-16:00\"]")
    # Finally, actually build it against a throwaway store.
    with tempfile.TemporaryDirectory() as d:
        p = Path(d) / "c.json"
        p.write_text(json.dumps(cfg))
        BUILDERS[cfg["type"]](p, Store(str(Path(d) / "v.db")))


def list_templates() -> list[dict]:
    out = []
    for p in sorted(TEMPLATE_DIR.glob("*.json")):
        cfg = json.loads(p.read_text())
        out.append({"id": p.stem, **cfg.get("template", {}), "config": {k: v for k, v in cfg.items() if k != "template"}})
    return out


class Registry:
    def __init__(self, store: Store | None = None, provider=None, config_dir: Path | None = None):
        self.store = store or Store()
        self.provider = provider or get_provider()
        self.config_dir = Path(config_dir or CONFIG_DIR)
        self.config_dir.mkdir(parents=True, exist_ok=True)
        self._sig = None
        self._agents: dict[str, BookingAgent] = {}
        self._lock = threading.Lock()

    def _signature(self):
        return tuple(sorted((p.name, p.stat().st_mtime_ns) for p in self.config_dir.glob("*.json")))

    @property
    def agents(self) -> dict[str, BookingAgent]:
        sig = self._signature()
        if sig != self._sig:
            with self._lock:
                if sig != self._sig:
                    self._agents = self._load()
                    self._sig = sig
        return self._agents

    def _load(self) -> dict[str, BookingAgent]:
        agents: dict[str, BookingAgent] = {}
        for path in sorted(self.config_dir.glob("*.json")):
            cfg = json.loads(path.read_text())
            kind = cfg.get("type")
            if kind not in BUILDERS:
                raise ValueError(f"{path.name}: 'type' must be one of {', '.join(BUILDERS)}")
            biz = BUILDERS[kind](path, self.store)
            if biz.key in agents:
                raise ValueError(f"{path.name}: duplicate key '{biz.key}'")
            agents[biz.key] = BookingAgent(biz, self.store, provider=self.provider)
        return agents

    def save(self, cfg: dict) -> Path:
        validate_config(cfg)
        path = self.config_dir / f"{cfg['key']}.json"
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(cfg, indent=2, ensure_ascii=False) + "\n")
        tmp.replace(path)
        return path

    def delete(self, key: str) -> bool:
        path = self.config_dir / f"{key}.json"
        if KEY_RE.match(key) and path.exists():
            path.unlink()
            return True
        return False


def load_agents(store: Store | None = None, provider=None) -> dict[str, BookingAgent]:
    return Registry(store, provider).agents
