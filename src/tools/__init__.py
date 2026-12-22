"""Claude tools: JSON schemas exposed to the model + validated handlers that call
the provider service layer."""
from .registry import ToolRegistry, build_default_registry  # noqa: F401
