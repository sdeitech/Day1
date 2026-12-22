"""Builds the process-wide agent from environment configuration."""
from __future__ import annotations

from functools import lru_cache

from tools.registry import build_default_registry

from .config import AgentConfig
from .llm_client import AnthropicLLMClient
from .orchestrator import BookingAgent


@lru_cache(maxsize=1)
def get_agent() -> BookingAgent:
    config = AgentConfig.from_env()
    registry = build_default_registry(retry_attempts=config.tool_retry_attempts,
                                      backoff_seconds=config.tool_retry_backoff_seconds)
    return BookingAgent(llm=AnthropicLLMClient(config), registry=registry, config=config)
