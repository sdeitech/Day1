"""Redis-backed store for active conversation state, with a per-session turn lock."""
from __future__ import annotations

from contextlib import asynccontextmanager

import redis.asyncio as redis

from app.core.config import Settings, get_settings
from app.sessions.state import SessionState

_KEY = "clinic_voice:session:{}"
_LOCK = "clinic_voice:session:{}:lock"


class SessionStore:
    def __init__(self, client: redis.Redis, settings: Settings):
        self.redis = client
        self.settings = settings

    async def save(self, state: SessionState) -> None:
        history = state.history
        limit = self.settings.max_history_messages
        if len(history) > limit:
            # Trim from the front but always start on a user message so tool-call pairs stay intact.
            trimmed = history[-limit:]
            while trimmed and trimmed[0].get("role") != "user":
                trimmed = trimmed[1:]
            state.history = trimmed
        await self.redis.set(
            _KEY.format(state.session_id), state.model_dump_json(), ex=self.settings.session_idle_ttl_seconds
        )

    async def load(self, session_id: str) -> SessionState | None:
        raw = await self.redis.get(_KEY.format(session_id))
        return SessionState.model_validate_json(raw) if raw else None

    async def delete(self, session_id: str) -> None:
        await self.redis.delete(_KEY.format(session_id))

    @asynccontextmanager
    async def turn_lock(self, session_id: str, timeout: int = 120):
        """Serialises turns for one session across workers."""
        lock = self.redis.lock(_LOCK.format(session_id), timeout=timeout, blocking_timeout=timeout)
        acquired = await lock.acquire()
        try:
            yield acquired
        finally:
            if acquired:
                try:
                    await lock.release()
                except Exception:  # lock may have expired
                    pass


_client: redis.Redis | None = None


def get_redis() -> redis.Redis:
    global _client
    if _client is None:
        _client = redis.from_url(get_settings().redis_url, decode_responses=True)
    return _client


async def close_redis() -> None:
    global _client
    if _client is not None:
        await _client.aclose()
    _client = None


def get_session_store() -> SessionStore:
    return SessionStore(get_redis(), get_settings())
