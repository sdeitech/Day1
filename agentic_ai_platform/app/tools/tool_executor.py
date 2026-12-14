"""Tool execution engine: validates inputs, enforces confirmation and idempotency for actions,
catches provider failures, and writes an audit log line for every execution."""
from __future__ import annotations

import logging
from typing import Any

from pydantic import ValidationError

from app.integrations.base_integration import IntegrationError

from .tool_registry import ToolContext, ToolRegistry, ToolResult

audit = logging.getLogger("audit")
log = logging.getLogger(__name__)

IDEMPOTENCY_TTL = 7 * 24 * 3600


class ToolExecutor:
    def __init__(self, registry: ToolRegistry, store, db=None):
        self.registry = registry
        self.store = store
        self.db = db  # database.models.Database: permanent audit records

    def execute(self, tool_name: str, params: dict[str, Any], ctx: ToolContext) -> ToolResult:
        result = self._execute(tool_name, params, ctx)
        audit.info("tool=%s success=%s user=%s conversation=%s task=%s confirmed=%s error=%s",
                   result.tool, result.success, ctx.user_id, ctx.conversation_id, ctx.task_id, ctx.confirmed, result.error)
        if self.db is not None:
            try:
                self.db.record_tool_run(tool=result.tool, user_id=ctx.user_id, conversation_id=ctx.conversation_id,
                                        task_id=ctx.task_id, confirmed=ctx.confirmed, success=result.success,
                                        error=result.error)
            except Exception:  # the log line above still holds the record
                log.exception("Could not write audit record to the database")
        return result

    def _execute(self, tool_name: str, params: dict[str, Any], ctx: ToolContext) -> ToolResult:
        def fail(error: str) -> ToolResult:
            return ToolResult(success=False, tool=tool_name, error=error)

        tool = self.registry.get(tool_name)
        if tool is None:
            return fail("Tool is not registered")

        try:
            validated = tool.input_model.model_validate(params)
        except ValidationError as e:
            return fail("Invalid input: " + "; ".join(f"{'.'.join(map(str, x['loc']))}: {x['msg']}" for x in e.errors()))

        idem_key = None
        if tool.side_effect:
            if not ctx.confirmed:
                return fail("User confirmation required")
            if not ctx.idempotency_key:
                return fail("Idempotency key required")
            idem_key = f"idem:{tool_name}:{ctx.idempotency_key}"
            previous = self.store.get(idem_key)
            if previous is not None:  # already done: return the same result, don't act twice
                return ToolResult.model_validate(previous)

        try:
            result = ToolResult(success=True, tool=tool_name, data=tool.run(validated, ctx))
        except IntegrationError as e:
            return fail(str(e))
        except Exception as e:  # a buggy tool must not crash the request
            log.exception("Tool %s crashed", tool_name)
            return fail(f"Internal tool error: {e.__class__.__name__}")

        if idem_key:
            self.store.set(idem_key, result.model_dump(mode="json"), ttl=IDEMPOTENCY_TTL)
        return result
