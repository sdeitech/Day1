"""Run the sample documents through one real provider only (no fallback), to check its adapter end to end.

    python scripts/try_provider.py gemini            # all samples
    python scripts/try_provider.py gemini rx_clean.png
    python scripts/try_provider.py gemini --models   # list the models your key can use

Keys are read from .env. Only synthetic sample documents are sent.
"""

import asyncio
import json
import sys
import time
from datetime import date
from pathlib import Path

import httpx
from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
load_dotenv(ROOT / ".env")

import os  # noqa: E402

from ai.config import build_gateway  # noqa: E402
from extraction.gate import Store  # noqa: E402
from extraction.service import ExtractionService  # noqa: E402

KINDS = {"pdf": "application/pdf", "png": "image/png", "jpg": "image/jpeg"}


async def list_models() -> None:
    async with httpx.AsyncClient(timeout=30) as client:
        response = await client.get("https://generativelanguage.googleapis.com/v1beta/models",
                                    headers={"x-goog-api-key": os.environ["GEMINI_API_KEY"]}, params={"pageSize": 200})
        if response.status_code != 200:
            print("Error", response.status_code, response.json().get("error", {}).get("message", ""))
            return
        for model in response.json().get("models", []):
            if "generateContent" in model.get("supportedGenerationMethods", []):
                print(model["name"].removeprefix("models/"), "-", model.get("displayName", ""))


async def main(provider: str, names: list[str]) -> None:
    env = dict(os.environ) | {"AI_PROVIDER": provider, "AI_FALLBACKS": "", "AI_ROUTES": ""}
    gateway = build_gateway(env)
    if provider not in gateway.providers:
        print(f"{provider} is not configured. Add its key and model to .env.")
        return
    gateway.routing.fallbacks = []  # this provider only, so its own answers are tested
    service = ExtractionService(gateway, Store(":memory:"))
    expected = json.loads((ROOT / "samples" / "expected.json").read_text())
    for name in names or list(expected):
        started = time.perf_counter()
        data = (ROOT / "samples" / name).read_bytes()
        try:
            result = await service.extract(data, KINDS[name.rsplit(".", 1)[1]], name)
        except Exception as error:  # file or type errors
            print(f"{name:36} ERROR {error}")
            continue
        seconds = time.perf_counter() - started
        rules = [f["rule"] for f in result.get("findings", [])]
        error = (result.get("error") or {}).get("error_code", "")
        print(f"{name:36} {result['status']:9} expected {expected.get(name, '?'):30} {seconds:5.1f}s {rules or ''} {error}")
    await gateway.providers[provider].client.aclose()


if __name__ == "__main__":
    args = sys.argv[1:] or ["gemini"]
    if "--models" in args:
        asyncio.run(list_models())
    else:
        asyncio.run(main(args[0], args[1:]))
