"""Builds the gateway from environment variables. Credentials are read here and nowhere else.

AI_PROVIDER         primary provider: local, anthropic, openai, gemini or azure
AI_FALLBACKS        comma-separated fallback providers, in order
AI_ROUTES           optional JSON, a provider order per task, e.g. {"pharmacy_invoice": ["azure", "openai"]}
AI_MAX_ATTEMPTS, AI_ATTEMPT_TIMEOUT, AI_TOTAL_TIMEOUT
ANTHROPIC_API_KEY + MODEL_ID, OPENAI_API_KEY + OPENAI_MODEL, GEMINI_API_KEY + GEMINI_MODEL,
AZURE_DI_ENDPOINT + AZURE_DI_KEY
AI_LOCAL_OCR        "off" to disable the offline OCR provider
"""

from __future__ import annotations

import importlib.util
import json
import os
from typing import Mapping

import httpx

from ai.contracts import AIProvider
from ai.gateway import AIGateway, RetryPolicy, Routing
from ai.providers.anthropic import AnthropicProvider
from ai.providers.azure import AzureDocumentProvider
from ai.providers.gemini import GeminiProvider
from ai.providers.local import LocalProvider
from ai.providers.local_ocr import LocalOCRProvider
from ai.providers.openai import OpenAIProvider


def providers(env: Mapping[str, str], client: httpx.AsyncClient) -> dict[str, AIProvider]:
    """Only providers with credentials are registered. Adding a provider means adding one line here."""
    found: dict[str, AIProvider] = {"local": LocalProvider()}
    if env.get("AI_LOCAL_OCR", "on") != "off" and importlib.util.find_spec("rapidocr_onnxruntime"):
        found["local_ocr"] = LocalOCRProvider()  # optional offline OCR for photos and scans
    if env.get("ANTHROPIC_API_KEY") and env.get("MODEL_ID"):
        found["anthropic"] = AnthropicProvider(client, env["ANTHROPIC_API_KEY"], env["MODEL_ID"])
    if env.get("OPENAI_API_KEY") and env.get("OPENAI_MODEL"):
        found["openai"] = OpenAIProvider(client, env["OPENAI_API_KEY"], env["OPENAI_MODEL"])
    if env.get("GEMINI_API_KEY") and env.get("GEMINI_MODEL"):
        found["gemini"] = GeminiProvider(client, env["GEMINI_API_KEY"], env["GEMINI_MODEL"])
    if env.get("AZURE_DI_ENDPOINT") and env.get("AZURE_DI_KEY"):
        found["azure"] = AzureDocumentProvider(client, env["AZURE_DI_ENDPOINT"], env["AZURE_DI_KEY"])
    return found


def routing(env: Mapping[str, str]) -> Routing:
    # Same behaviour as before for existing users: a key and model for the old provider make it the primary.
    default = "anthropic" if env.get("ANTHROPIC_API_KEY") and env.get("MODEL_ID") else "local"
    per_task = json.loads(env["AI_ROUTES"]) if env.get("AI_ROUTES") else {}
    fallbacks = [n.strip() for n in env.get("AI_FALLBACKS", "").split(",") if n.strip()]
    if not env.get("AI_PROVIDER") and not env.get("AI_FALLBACKS"):
        fallbacks = ["local_ocr"]  # demo mode: text PDFs by rules, photos by offline OCR (skipped if not installed)
    return Routing(env.get("AI_PROVIDER", default).strip() or default, fallbacks, per_task)


def retry_policy(env: Mapping[str, str]) -> RetryPolicy:
    return RetryPolicy(max_attempts=max(1, min(int(env.get("AI_MAX_ATTEMPTS", 3)), 5)),
                       attempt_timeout=float(env.get("AI_ATTEMPT_TIMEOUT", 30)), total_timeout=float(env.get("AI_TOTAL_TIMEOUT", 90)))


def build_gateway(env: Mapping[str, str] | None = None, client: httpx.AsyncClient | None = None) -> AIGateway:
    env = os.environ if env is None else env
    client = client or httpx.AsyncClient(timeout=httpx.Timeout(30.0, connect=10.0))
    return AIGateway(providers(env, client), routing(env), retry_policy(env))
