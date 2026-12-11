"""In-memory session store with TTL eviction and a hard capacity cap.

Still process-local, in-memory state (no persistence, no sharing
across replicas) — this closes the "unbounded memory growth" gap
named in Operational_Playbook.md (§6), it does not resolve the larger
"needs a shared store for multi-replica deployment" gap, which is
still called out as not implemented.
"""

from __future__ import annotations

import threading
import time
from dataclasses import dataclass, field

from .core.agent import Agent


@dataclass
class _Entry:
    agent: Agent
    last_active: float = field(default_factory=time.monotonic)


class SessionStore:
    def __init__(self, ttl_seconds: int, max_sessions: int) -> None:
        self._ttl = ttl_seconds
        self._max_sessions = max_sessions
        self._entries: dict[str, _Entry] = {}
        self._lock = threading.Lock()

    def _evict_expired_locked(self) -> None:
        if self._ttl <= 0:
            return
        cutoff = time.monotonic() - self._ttl
        expired = [sid for sid, entry in self._entries.items() if entry.last_active < cutoff]
        for sid in expired:
            del self._entries[sid]

    def create(self, session_id: str, agent: Agent) -> bool:
        """Returns False (and stores nothing) if the store is at capacity."""
        with self._lock:
            self._evict_expired_locked()
            if len(self._entries) >= self._max_sessions:
                return False
            self._entries[session_id] = _Entry(agent=agent)
            return True

    def get(self, session_id: str) -> Agent | None:
        with self._lock:
            self._evict_expired_locked()
            entry = self._entries.get(session_id)
            if entry is None:
                return None
            entry.last_active = time.monotonic()
            return entry.agent

    def delete(self, session_id: str) -> None:
        with self._lock:
            self._entries.pop(session_id, None)

    def __len__(self) -> int:
        with self._lock:
            self._evict_expired_locked()
            return len(self._entries)
