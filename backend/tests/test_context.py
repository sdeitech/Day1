from booking_agent.core.context import TaskState


def test_missing_fields_all_empty():
    state = TaskState(required_fields=("a", "b", "c"))
    assert set(state.missing_fields()) == {"a", "b", "c"}
    assert not state.is_ready_for_check()


def test_missing_fields_partial():
    state = TaskState(required_fields=("a", "b", "c"))
    state.set_slots(a="x", b="y")
    assert state.missing_fields() == ["c"]


def test_ready_for_check_when_all_present():
    state = TaskState(required_fields=("a", "b"))
    state.set_slots(a="x", b="y")
    assert state.is_ready_for_check()
    assert not state.is_ready_to_execute()  # availability not yet confirmed


def test_ready_to_execute_requires_available_status():
    state = TaskState(required_fields=("a",))
    state.set_slots(a="x")
    state.availability_status = "available"
    assert state.is_ready_to_execute()


def test_reset_execution_outcome_clears_stale_results():
    state = TaskState(
        availability_status="available",
        execution_status="confirmed",
        execution_reference="X",
        approval_status="approved",
    )
    state.reset_execution_outcome()
    assert state.availability_status is None
    assert state.execution_status is None
    assert state.execution_reference is None
    assert state.approval_status is None


def test_set_slots_ignores_none_and_reports_change():
    state = TaskState(required_fields=("a",))
    changed = state.set_slots(a=None)
    assert changed is False
    assert state.slots == {}

    changed = state.set_slots(a="x")
    assert changed is True

    changed_again = state.set_slots(a="x")
    assert changed_again is False
