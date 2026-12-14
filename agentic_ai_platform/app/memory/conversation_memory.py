"""Conversation memory: saves conversations and tasks in a key-value store.

Two store backends: InMemoryStore (development, tests) and RedisStore (shared and persistent)."""
from __future__ import annotations

import json
import threading
import time
from contextlib import contextmanager
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field

from .task_state import TaskState, new_id, utcnow

TTL_SECONDS = 30 * 24 * 3600


class NotFoundError(Exception):
    pass


class Message(BaseModel):
    role: Literal["user", "assistant"]
    content: str
    created_at: datetime = Field(default_factory=utcnow)


class Conversation(BaseModel):
    conversation_id: str = Field(default_factory=lambda: new_id("conv"))
    user_id: str
    messages: list[Message] = Field(default_factory=list)
    active_task_id: str | None = None
    task_ids: list[str] = Field(default_factory=list)
    created_at: datetime = Field(default_factory=utcnow)
    updated_at: datetime = Field(default_factory=utcnow)


# ---------------------------------------------------------------- store backends

class InMemoryStore:
    def __init__(self) -> None:
        self._data: dict[str, tuple[str, float | None]] = {}
        self._mutex = threading.RLock()
        self._locks: dict[str, threading.Lock] = {}

    def get(self, key: str) -> Any | None:
        with self._mutex:
            item = self._data.get(key)
            if item is None or (item[1] and item[1] < time.time()):
                self._data.pop(key, None)
                return None
            return json.loads(item[0])

    def set(self, key: str, value: Any, ttl: int | None = None) -> None:
        with self._mutex:
            self._data[key] = (json.dumps(value, default=str), time.time() + ttl if ttl else None)

    def incr(self, key: str, ttl: int) -> int:
        """Counter that resets `ttl` seconds after it was first incremented (used for rate limiting)."""
        with self._mutex:
            count = (self.get(key) or 0) + 1
            expires = self._data[key][1] if count > 1 else time.time() + ttl
            self._data[key] = (json.dumps(count), expires)
            return count

    @contextmanager
    def lock(self, name: str, timeout: int = 30):
        with self._mutex:
            lk = self._locks.setdefault(name, threading.Lock())
        if not lk.acquire(timeout=timeout):
            raise TimeoutError(f"Could not acquire lock {name}")
        try:
            yield
        finally:
            lk.release()


class RedisStore:
    def __init__(self, url: str) -> None:
        import redis

        self.r = redis.Redis.from_url(url, decode_responses=True)

    def get(self, key: str) -> Any | None:
        raw = self.r.get(key)
        return json.loads(raw) if raw is not None else None

    def set(self, key: str, value: Any, ttl: int | None = None) -> None:
        self.r.set(key, json.dumps(value, default=str), ex=ttl)

    def incr(self, key: str, ttl: int) -> int:
        pipe = self.r.pipeline()
        pipe.incr(key)
        pipe.expire(key, ttl, nx=True)
        return int(pipe.execute()[0])

    @contextmanager
    def lock(self, name: str, timeout: int = 30):
        with self.r.lock(f"lock:{name}", timeout=timeout, blocking_timeout=timeout):
            yield


def build_store(cfg):
    return RedisStore(cfg["REDIS_URL"]) if cfg["STATE_BACKEND"] == "redis" else InMemoryStore()


# ---------------------------------------------------------------- conversation + task persistence

class ConversationMemory:
    def __init__(self, store):
        self.store = store

    def create(self, user_id: str) -> Conversation:
        conv = Conversation(user_id=user_id)
        self.save(conv)
        return conv

    def get(self, conversation_id: str, user_id: str) -> Conversation:
        raw = self.store.get(f"conv:{conversation_id}")
        # Same error for "missing" and "someone else's", so IDs can't be probed.
        if raw is None or raw.get("user_id") != user_id:
            raise NotFoundError("Conversation not found")
        return Conversation.model_validate(raw)

    def save(self, conv: Conversation) -> None:
        conv.updated_at = utcnow()
        self.store.set(f"conv:{conv.conversation_id}", conv.model_dump(mode="json"), ttl=TTL_SECONDS)

    def add_message(self, conv: Conversation, role: str, content: str) -> None:
        conv.messages.append(Message(role=role, content=content))

    def get_task(self, task_id: str, user_id: str) -> TaskState:
        raw = self.store.get(f"task:{task_id}")
        if raw is None or raw.get("user_id") != user_id:
            raise NotFoundError("Task not found")
        return TaskState.model_validate(raw)

    def save_task(self, task: TaskState) -> None:
        task.updated_at = utcnow()
        self.store.set(f"task:{task.task_id}", task.model_dump(mode="json"), ttl=TTL_SECONDS)

    def active_task(self, conv: Conversation) -> TaskState | None:
        if not conv.active_task_id:
            return None
        try:
            return self.get_task(conv.active_task_id, conv.user_id)
        except NotFoundError:
            conv.active_task_id = None
            return None
