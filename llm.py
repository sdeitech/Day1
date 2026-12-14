"""Pick a free LLM provider and talk to it.

Groq, Ollama and Gemini all speak the OpenAI API format, so the same
`OpenAI` client works for all of them: only base_url, key and model change.

Free tiers have per-minute limits (Groq: 8,000 tokens/minute per model). So we
keep a list of models: if the first one hits its limit, we fall back to the next.
"""
import os

from dotenv import load_dotenv
from openai import OpenAI, RateLimitError

load_dotenv()

PROVIDERS = {
    "groq": {
        "base_url": "https://api.groq.com/openai/v1",
        "key_env": "GROQ_API_KEY",
        # first = preferred; the rest are fallbacks when it is rate limited
        "models": ["openai/gpt-oss-120b", "openai/gpt-oss-20b"],
    },
    "ollama": {
        "base_url": "http://localhost:11434/v1",
        "key_env": None,  # local, no key needed
        "models": ["llama3.2"],
    },
    "gemini": {
        "base_url": "https://generativelanguage.googleapis.com/v1beta/openai/",
        "key_env": "GEMINI_API_KEY",
        "models": ["gemini-2.5-flash"],
    },
}


class LLM:
    """The LLM the agent talks to, configured from .env."""

    def __init__(self):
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

        model_override = (os.getenv("LLM_MODEL") or "").strip()
        self.provider = provider
        self.models = [model_override] if model_override else cfg["models"]
        self.client = OpenAI(base_url=cfg["base_url"], api_key=api_key)

    @property
    def label(self) -> str:
        fallback = f" (fallback: {', '.join(self.models[1:])})" if len(self.models) > 1 else ""
        return f"{self.provider} / {self.models[0]}{fallback}"

    def complete(self, messages: list[dict], tools: list[dict]):
        """One LLM call. Returns the assistant message (text and/or tool calls)."""
        for i, model in enumerate(self.models):
            is_last = i == len(self.models) - 1
            try:
                # Not the last model? Don't wait on a rate limit, switch model instead.
                client = self.client if is_last else self.client.with_options(max_retries=0)
                response = client.chat.completions.create(
                    model=model, messages=messages, tools=tools, temperature=0.2, **self._options(model))
                return response.choices[0].message
            except RateLimitError:
                if is_last:
                    raise

    @staticmethod
    def _options(model: str) -> dict:
        # gpt-oss models "think" before answering; low effort = faster, fewer tokens.
        return {"reasoning_effort": "low"} if "gpt-oss" in model else {}
