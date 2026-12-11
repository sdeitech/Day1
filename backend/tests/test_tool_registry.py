import time

import booking_agent.domains.clinic as clinic_module
from booking_agent.core.tool_registry import (
    ToolDefinition,
    TransientToolError,
    execute_tool,
    execute_tool_definition,
)
from booking_agent.domains.clinic import _TOOL_SPECS as CLINIC_TOOL_SPECS


def test_execute_unknown_tool():
    result = execute_tool(CLINIC_TOOL_SPECS, "delete_everything", {})
    assert result["status"] == "error"


def test_execute_missing_required_args():
    result = execute_tool(CLINIC_TOOL_SPECS, "get_doctors", {})
    assert result["status"] == "error"
    assert "clinic_id" in result["error"]


def test_execute_search_clinics_wraps_list_result(monkeypatch):
    monkeypatch.setattr(
        clinic_module,
        "_search_backend",
        lambda query: [{"place_id": "osm:1", "name": "City Clinic", "display_name": "City Clinic, Downtown"}],
    )
    result = execute_tool(CLINIC_TOOL_SPECS, "search_clinics", {"name": "City"})
    assert result["status"] == "ok"
    assert result["results"][0]["name"] == "City Clinic"


def test_execute_invalid_date_is_handled_not_raised():
    result = execute_tool(
        CLINIC_TOOL_SPECS,
        "check_appointment_availability",
        {
            "clinic_id": "CLN-001",
            "doctor_id": "DOC-101",
            "appointment_date": "bad-date",
            "appointment_time": "09:00",
        },
    )
    assert result["status"] == "error"


# ---------------------------------------------------------------------------
# Real timeout/retry mechanism (core/tool_registry.py), not just metadata.
# ---------------------------------------------------------------------------


def test_slow_handler_times_out():
    def slow_handler() -> dict:
        time.sleep(0.3)
        return {"status": "ok"}

    tool_def = ToolDefinition(
        name="slow_tool",
        description="test",
        input_schema={"type": "object", "properties": {}},
        handler=slow_handler,
        timeout_seconds=0.05,
    )
    result = execute_tool_definition(tool_def, {})
    assert result["status"] == "error"
    assert "timed out" in result["error"]


def test_transient_error_is_retried_until_it_succeeds():
    calls = {"count": 0}

    def flaky_handler() -> dict:
        calls["count"] += 1
        if calls["count"] < 3:
            raise TransientToolError("simulated transient failure")
        return {"status": "ok", "attempt": calls["count"]}

    tool_def = ToolDefinition(
        name="flaky_tool",
        description="test",
        input_schema={"type": "object", "properties": {}},
        handler=flaky_handler,
        max_retries=5,
    )
    result = execute_tool_definition(tool_def, {})
    assert result == {"status": "ok", "attempt": 3}
    assert calls["count"] == 3


def test_transient_error_exhausts_retries_and_returns_structured_error():
    def always_flaky() -> dict:
        raise TransientToolError("always fails")

    tool_def = ToolDefinition(
        name="always_flaky_tool",
        description="test",
        input_schema={"type": "object", "properties": {}},
        handler=always_flaky,
        max_retries=2,
    )
    result = execute_tool_definition(tool_def, {})
    assert result["status"] == "error"
    assert "after 3 attempt(s)" in result["error"]


def test_non_transient_exception_is_not_retried():
    calls = {"count": 0}

    def broken_handler() -> dict:
        calls["count"] += 1
        raise RuntimeError("not transient")

    tool_def = ToolDefinition(
        name="broken_tool",
        description="test",
        input_schema={"type": "object", "properties": {}},
        handler=broken_handler,
        max_retries=5,
    )
    result = execute_tool_definition(tool_def, {})
    assert result["status"] == "error"
    assert calls["count"] == 1  # not retried — only TransientToolError is
