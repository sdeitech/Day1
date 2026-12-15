"""Search available flower products."""

from __future__ import annotations

from typing import Any

from app.repositories.interfaces import FloristRepository
from app.tools.base import BaseTool, FieldSpec, RiskLevel, ToolMetadata


class SearchFlowersTool(BaseTool):
    metadata = ToolMetadata(
        name="search_flowers",
        domain="florist",
        description="Search catalog for matching flower types or bouquets.",
        input_schema={"query": FieldSpec(type=str, non_empty=True)},
        output_schema={"products": FieldSpec(type=list), "count": FieldSpec(type=int)},
        required_permissions=("florist:read",),
        risk_level=RiskLevel.LOW,
    )

    def __init__(self, repo: FloristRepository) -> None:
        self.repo = repo

    async def run(self, args: dict[str, Any]) -> dict[str, Any]:
        products = self.repo.search_flowers(args["query"])
        return {"products": products, "count": len(products)}
