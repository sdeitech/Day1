"""Base tool contract, typed schema validator, risk classification, and retry policy."""

from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from enum import Enum
from typing import Any

from app.core.exceptions import ValidationError


class RiskLevel(str, Enum):
    LOW = "low"
    MEDIUM = "medium"
    HIGH = "high"


@dataclass(frozen=True)
class RetryPolicy:
    max_retries: int = 2
    backoff_seconds: float = 0.05


@dataclass(frozen=True)
class FieldSpec:
    """Typed schema specification for a single tool input/output field."""

    type: type | tuple[type, ...]
    required: bool = True
    non_empty: bool = False
    min_value: float | None = None
    max_value: float | None = None
    choices: tuple[Any, ...] | None = None


def validate_payload(schema: dict[str, FieldSpec], payload: dict[str, Any], *, label: str = "input") -> dict[str, Any]:
    """Strictly validate a dict payload against a FieldSpec schema."""
    if not isinstance(payload, dict):
        raise ValidationError(f"{label} must be a JSON object.")

    unknown = set(payload.keys()) - set(schema.keys())
    if unknown:
        raise ValidationError(f"Unexpected {label} field(s): {', '.join(sorted(unknown))}")

    cleaned: dict[str, Any] = {}
    for name, spec in schema.items():
        if name not in payload or payload[name] is None:
            if spec.required:
                raise ValidationError(f"Missing required {label} field '{name}'.")
            continue
        val = payload[name]
        # bool is a subclass of int in Python; reject bool when expecting int/float.
        if isinstance(val, bool) and spec.type is not bool and not (isinstance(spec.type, tuple) and bool in spec.type):
            raise ValidationError(f"Invalid type for {label}.{name}: expected {spec.type}, got bool.")
        if not isinstance(val, spec.type):
            raise ValidationError(f"Invalid type for {label}.{name}: expected {spec.type}, got {type(val).__name__}.")
        if spec.non_empty and isinstance(val, str) and not val.strip():
            raise ValidationError(f"Field {label}.{name} cannot be empty.")
        if spec.min_value is not None and isinstance(val, (int, float)) and val < spec.min_value:
            raise ValidationError(f"Field {label}.{name} must be >= {spec.min_value}.")
        if spec.max_value is not None and isinstance(val, (int, float)) and val > spec.max_value:
            raise ValidationError(f"Field {label}.{name} must be <= {spec.max_value}.")
        if spec.choices is not None and val not in spec.choices:
            raise ValidationError(f"Field {label}.{name} must be one of {spec.choices}.")
        cleaned[name] = val.strip() if isinstance(val, str) else val
    return cleaned


@dataclass(frozen=True)
class ToolMetadata:
    """Declarative metadata for a registered tool."""

    name: str
    domain: str  # "clinic" | "florist" | "common"
    description: str
    input_schema: dict[str, FieldSpec]
    output_schema: dict[str, FieldSpec]
    required_permissions: tuple[str, ...] = ()
    risk_level: RiskLevel = RiskLevel.LOW
    timeout_seconds: float = 5.0
    retry_policy: RetryPolicy = field(default_factory=RetryPolicy)
    idempotent: bool = True
    requires_confirmation: bool = False

    def to_dict(self) -> dict[str, Any]:
        return {
            "name": self.name,
            "domain": self.domain,
            "description": self.description,
            "risk_level": self.risk_level.value,
            "timeout_seconds": self.timeout_seconds,
            "max_retries": self.retry_policy.max_retries,
            "idempotent": self.idempotent,
            "requires_confirmation": self.requires_confirmation,
            "required_permissions": list(self.required_permissions),
            "input_fields": {
                k: {"required": v.required, "type": getattr(v.type, "__name__", str(v.type))}
                for k, v in self.input_schema.items()
            },
        }


class BaseTool(ABC):
    """Base class for all deterministic Python tools."""

    metadata: ToolMetadata

    def validate_input(self, args: dict[str, Any]) -> dict[str, Any]:
        return validate_payload(self.metadata.input_schema, args, label=f"{self.metadata.name}.input")

    def validate_output(self, result: dict[str, Any]) -> dict[str, Any]:
        return validate_payload(self.metadata.output_schema, result, label=f"{self.metadata.name}.output")

    @abstractmethod
    async def run(self, args: dict[str, Any]) -> dict[str, Any]:
        """Execute deterministic logic after input validation."""
