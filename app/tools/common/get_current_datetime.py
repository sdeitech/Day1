"""Tool to fetch current date/time in configured timezone."""

from __future__ import annotations

from datetime import datetime
from typing import Any
from zoneinfo import ZoneInfo

from app.tools.base import BaseTool, FieldSpec, RiskLevel, ToolMetadata


class GetCurrentDatetimeTool(BaseTool):
    metadata = ToolMetadata(
        name="get_current_datetime",
        domain="common",
        description="Return current date and time in the configured timezone.",
        input_schema={"timezone": FieldSpec(type=str, required=False, non_empty=True)},
        output_schema={"iso_datetime": FieldSpec(type=str), "date": FieldSpec(type=str), "timezone": FieldSpec(type=str)},
        risk_level=RiskLevel.LOW,
    )

    def __init__(self, default_tz: str = "Asia/Kolkata") -> None:
        self.default_tz = default_tz

    async def run(self, args: dict[str, Any]) -> dict[str, Any]:
        tz_name = args.get("timezone") or self.default_tz
        now = datetime.now(ZoneInfo(tz_name))
        return {"iso_datetime": now.isoformat(), "date": now.date().isoformat(), "timezone": tz_name}
