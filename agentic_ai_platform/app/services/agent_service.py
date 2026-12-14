"""Agent service: builds all components once at startup and is what the API routes call."""
from __future__ import annotations

import httpx

from database.models import Database

from app.agent.execution_manager import ExecutionManager
from app.agent.orchestrator import Orchestrator
from app.agent.planner import default_catalog
from app.integrations.currency_api import FrankfurterRates
from app.integrations.healthcare_api import SandboxClinicProvider
from app.integrations.news_api import NewsAPI
from app.integrations.restaurant_api import SandboxRestaurantProvider
from app.integrations.weather_api import OpenMeteoWeather
from app.llm.model_manager import ModelManager
from app.memory.context_manager import ContextManager
from app.memory.conversation_memory import ConversationMemory, build_store
from app.tools.currency.tool import ExchangeRateTool
from app.tools.healthcare.tools import ClinicBookTool, ClinicSearchTool
from app.tools.news.tool import LatestNewsTool
from app.tools.restaurant.tools import RestaurantBookTool, RestaurantSearchTool
from app.tools.tool_executor import ToolExecutor
from app.tools.tool_registry import ToolRegistry
from app.tools.weather.tool import CurrentWeatherTool
from app.validators.request_validator import ChatRequest, ExecuteRequest
from app.validators.response_validator import AgentResponse


def build_tool_registry(cfg, http_transport: httpx.BaseTransport | None = None) -> ToolRegistry:
    http = dict(timeout=cfg["HTTP_TIMEOUT_SECONDS"], max_retries=cfg["HTTP_MAX_RETRIES"], transport=http_transport)
    restaurants, clinics = SandboxRestaurantProvider(), SandboxClinicProvider()
    registry = ToolRegistry()
    news = NewsAPI(cfg.get("NEWS_API_KEY", ""), cfg.get("NEWS_DEFAULT_COUNTRY", "in"), **http)
    for tool in (CurrentWeatherTool(OpenMeteoWeather(**http)), ExchangeRateTool(FrankfurterRates(**http)),
                 LatestNewsTool(news),
                 RestaurantSearchTool(restaurants), RestaurantBookTool(restaurants),
                 ClinicSearchTool(clinics), ClinicBookTool(clinics)):
        registry.register(tool)
    return registry


class AgentService:
    def __init__(self, cfg, *, store=None, llm_overrides=None, http_transport=None, db=None):
        self.store = store or build_store(cfg)
        self.db = db or Database(cfg["DATABASE_URL"])
        self.registry = build_tool_registry(cfg, http_transport)
        self.memory = ConversationMemory(self.store)
        catalog = default_catalog()
        for t in catalog.all():  # fail at startup, not mid-conversation, if a task names a missing tool
            for tool in (t.info_tool, t.search_tool, t.book_tool):
                if tool and self.registry.get(tool) is None:
                    raise RuntimeError(f"Task {t.intent} uses unregistered tool {tool}")
        self.orchestrator = Orchestrator(
            models=ModelManager(cfg, overrides=llm_overrides),
            memory=self.memory,
            store=self.store,
            execution=ExecutionManager(ToolExecutor(self.registry, self.store, self.db), self.memory, self.db),
            catalog=catalog,
            context=ContextManager(cfg["DEFAULT_TIMEZONE"], cfg["HISTORY_WINDOW"]),
        )

    def chat(self, req: ChatRequest) -> AgentResponse:
        return self.orchestrator.handle_chat(req)

    def execute(self, req: ExecuteRequest) -> AgentResponse:
        return self.orchestrator.execute_task(req.conversation_id, req.task_id, req.user_id, req.confirm)

    def task_status(self, task_id: str, user_id: str) -> dict:
        return self.orchestrator.task_status(task_id, user_id)

    def tools(self) -> list[dict]:
        return self.registry.describe_all()
