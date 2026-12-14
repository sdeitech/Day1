"""Pick a free LLM provider.

Groq, Ollama and Gemini all speak the OpenAI API format, so the same
`OpenAI` client works for all of them: only base_url, key and model change.
"""
import os

from dotenv import load_dotenv
from openai import OpenAI

load_dotenv()

PROVIDERS = {
    "groq": {
        "base_url": "https://api.groq.com/openai/v1",
        "key_env": "GROQ_API_KEY",
        "model": "llama-3.3-70b-versatile",
    },
    "ollama": {
        "base_url": "http://localhost:11434/v1",
        "key_env": None,  # local, no key needed
        "model": "llama3.2",
    },
    "gemini": {
        "base_url": "https://generativelanguage.googleapis.com/v1beta/openai/",
        "key_env": "GEMINI_API_KEY",
        "model": "gemini-2.5-flash",
    },
}


def get_client() -> tuple[OpenAI, str, str]:
    """Return (client, model_name, provider_name) based on .env settings."""
    provider = (os.getenv("LLM_PROVIDER") or "").strip().lower()
    if not provider:
        provider = "groq" if os.getenv("GROQ_API_KEY") else "ollama"
    if provider not in PROVIDERS:
        raise RuntimeError(f"Unknown LLM_PROVIDER '{provider}'. Use one of: {', '.join(PROVIDERS)}")

    cfg = PROVIDERS[provider]
    api_key = "ollama"  # Ollama ignores the key, but the client requires one
    if cfg["key_env"]:
        api_key = os.getenv(cfg["key_env"], "").strip()
        if not api_key:
            raise RuntimeError(f"{cfg['key_env']} is missing in .env (needed for provider '{provider}').")

    model = (os.getenv("LLM_MODEL") or "").strip() or cfg["model"]
    return OpenAI(base_url=cfg["base_url"], api_key=api_key), model, provider
