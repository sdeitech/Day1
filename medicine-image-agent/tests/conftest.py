import asyncio
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "samples"))

from ai.contracts import AIProvider, AIResponse, Capability, ErrorKind, ProviderError  # noqa: E402


@pytest.fixture
def anyio_backend():
    return "asyncio"


class FakeProvider(AIProvider):
    """Plays back a script: each item is an AIResponse to return, a ProviderError to raise, or a number of seconds to hang."""

    def __init__(self, name, script, capabilities=frozenset(Capability), media=frozenset({"application/pdf", "image/png"})):
        self.name, self.script, self.capabilities, self.media_types = name, list(script), capabilities, media
        self.calls = 0

    async def execute(self, request):
        self.calls += 1
        step = self.script[min(self.calls, len(self.script)) - 1]
        if isinstance(step, (int, float)):
            await asyncio.sleep(step)
            return AIResponse(self.name, "fake", text="{}")
        if isinstance(step, Exception):
            raise step
        return step


def fail(name, kind, code="x"):
    return ProviderError(name, kind, code, f"{kind.value} failure")


def ok(name, text):
    return AIResponse(name, "fake", text=text)


async def no_sleep(_seconds):
    return None


__all__ = ["FakeProvider", "fail", "ok", "no_sleep", "ErrorKind"]
