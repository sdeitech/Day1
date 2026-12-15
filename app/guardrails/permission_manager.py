"""Role/permission and ownership checks for tool access."""

from __future__ import annotations

from app.core.exceptions import GuardrailViolationError
from app.tools.base import BaseTool

DEFAULT_PERMISSIONS = {
    "clinic:read",
    "clinic:write",
    "florist:read",
    "florist:write",
}


class PermissionManager:
    """Checks tool permissions and user ownership rules."""

    def __init__(self, user_permissions: dict[str, set[str]] | None = None) -> None:
        self.user_permissions = user_permissions or {}

    def check_tool_permission(self, user_id: str, tool: BaseTool, args: dict) -> None:
        perms = self.user_permissions.get(user_id, DEFAULT_PERMISSIONS)
        required = set(tool.metadata.required_permissions)
        missing = required - perms
        if missing:
            raise GuardrailViolationError(f"Permission denied for user '{user_id}': missing {', '.join(sorted(missing))}.")

        if "user_id" in args and args["user_id"] != user_id:
            raise GuardrailViolationError("Cross-user access blocked: tool user_id does not match active user.")
