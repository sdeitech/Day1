"""The ONLY place that knows which LLM provider is used.

Switching provider = change LLM_PROVIDER / LLM_MODEL / API key in .env and install
the matching langchain integration package (langchain-openai, langchain-anthropic, ...).
"""
from functools import lru_cache

from langchain.chat_models import init_chat_model
from langchain_core.language_models import BaseChatModel

from .config import get_settings


@lru_cache
def get_chat_model() -> BaseChatModel:
    settings = get_settings()
    kwargs = {}
    if settings.llm_temperature is not None:
        kwargs["temperature"] = settings.llm_temperature
    return init_chat_model(settings.llm_model, model_provider=settings.llm_provider, **kwargs)
