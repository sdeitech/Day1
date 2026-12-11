"""Minimal in-memory fixed-window rate limiter.

Scoped per-process deliberately: this matches the rest of the web
layer (in-memory sessions, no shared store) and is disclosed as a
single-instance-only control in docs/Operational_Playbook.md — running
multiple replicas behind a load balancer would give each replica its
own independent limit, not a combined one. A real multi-replica
deployment needs a shared store (e.g. Redis) for this to be meaningful
and is out of scope here, same as session sharing (see
Operational_Playbook.md).
"""

from __future__ import annotations

import threading
import time
from collections import deque


class FixedWindowRateLimiter:
    def __init__(self, limit_per_minute: int) -> None:
        self._limit = limit_per_minute
        self._hits: dict[str, deque[float]] = {}
        self._lock = threading.Lock()

    def allow(self, key: str) -> bool:
        if self._limit <= 0:
            return True
        now = time.monotonic()
        window_start = now - 60.0
        with self._lock:
            hits = self._hits.setdefault(key, deque())
            while hits and hits[0] < window_start:
                hits.popleft()
            if len(hits) >= self._limit:
                return False
            hits.append(now)
            return True
