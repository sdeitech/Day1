"""Agent Orchestrator implementing the full 16-stage deterministic execution lifecycle."""

from __future__ import annotations

import uuid
from typing import Any

from app.agent.context_manager import ContextManager
from app.agent.intent_classifier import IntentClassifier
from app.agent.planner import PlanValidator
from app.agent.response_generator import ResponseGenerator
from app.agent.task_decomposer import TaskDecomposer
from app.core.config import Settings
from app.core.exceptions import GuardrailViolationError, PlanningError, ToolExecutionError, ToolNotFoundError, ValidationError
from app.core.logging import AuditLogger
from app.execution.engine import ExecutionEngine
from app.execution.idempotency import IdempotencyManager
from app.execution.state_machine import TaskStateMachine
from app.guardrails.policy_engine import PolicyEngine
from app.integrations.llm.base import LLMProvider
from app.memory.conversation_memory import ConversationMemory
from app.models.execution import ExecutionRecord, ExecutionStatus, LifecycleStage
from app.models.task import TaskSpec, TaskStatus
from app.repositories.mock.execution_repo import InMemoryExecutionStore
from app.tools.registry import ToolRegistry

CONFIRM_WORDS = {"yes", "y", "confirm", "approved", "approve", "proceed", "ok", "okay", "book it", "place order"}
REJECT_WORDS = {"no", "n", "reject", "decline", "stop", "abort"}


class AgentOrchestrator:
    """Coordinates Intelligence, Deterministic Execution, Guardrails, and Memory."""

    def __init__(
        self,
        *,
        settings: Settings,
        llm: LLMProvider,
        registry: ToolRegistry,
        guardrails: PolicyEngine,
        store: InMemoryExecutionStore,
        logger: AuditLogger,
    ) -> None:
        self.settings = settings
        self.classifier = IntentClassifier(llm)
        self.context_mgr = ContextManager(timezone_name=settings.timezone)
        self.planner = PlanValidator(registry)
        self.memory = ConversationMemory(store, long_term_enabled=settings.long_term_memory_enabled)
        self.store = store
        self.logger = logger
        self.guardrails = guardrails
        self.idempotency = IdempotencyManager()
        self.engine = ExecutionEngine(
            registry=registry,
            guardrails=guardrails,
            idempotency=self.idempotency,
            logger=logger,
            max_tool_invocations=settings.max_tool_invocations,
        )

    @staticmethod
    def _resolve_task_inputs(task: TaskSpec, task_map: dict[str, TaskSpec]) -> dict[str, Any]:
        """Inject upstream deterministic tool results into downstream task arguments."""
        args = dict(task.input)
        tool = task.tool

        if tool == "check_doctor_availability":
            t1 = task_map["T1"].result or {}
            docs = t1.get("doctors", [])
            if not docs:
                raise ToolExecutionError("No doctors found matching that specialization.", retryable=False)
            args["doctor_id"] = docs[0]["doctor_id"]

        elif tool == "get_available_slots":
            if "T1" in task_map and task_map["T1"].tool == "find_doctors":
                t1 = task_map["T1"].result or {}
                t2 = task_map["T2"].result or {}
                if not t2.get("available", False):
                    raise ToolExecutionError(t2.get("reason", "Doctor is unavailable on that date."), retryable=False)
                args["doctor_id"] = t1["doctors"][0]["doctor_id"]
            elif "T1" in task_map and task_map["T1"].tool == "verify_appointment":
                v_res = task_map["T1"].result or {}
                if not v_res.get("verified"):
                    raise ToolExecutionError("Appointment not found or not authorized for this user.", retryable=False)
                args["doctor_id"] = v_res["appointment"]["doctor_id"]

        elif tool == "book_appointment":
            t1 = task_map["T1"].result or {}
            t3 = task_map["T3"].result or {}
            slots = t3.get("slots", [])
            if not slots:
                raise ToolExecutionError("No available appointment slots match your requested date/time.", retryable=False)
            args["doctor_id"] = t1["doctors"][0]["doctor_id"]
            args.setdefault("slot", slots[0])

        elif tool == "verify_appointment":
            if "T4" in task_map and task_map["T4"].result:
                args["appointment_id"] = task_map["T4"].result["appointment_id"]

        elif tool == "check_inventory":
            t1 = task_map["T1"].result or {}
            products = t1.get("products", [])
            if not products:
                raise ToolExecutionError("Requested flower product was not found in our catalog.", retryable=False)
            args["product_id"] = products[0]["product_id"]

        elif tool == "calculate_order_total":
            t1 = task_map["T1"].result or {}
            t2 = task_map["T2"].result or {}
            t3 = task_map["T3"].result or {}
            if not t2.get("sufficient", False):
                raise ToolExecutionError(
                    f"Insufficient stock for {t2.get('name', 'product')} (available: {t2.get('available_stock', 0)}).",
                    retryable=False,
                )
            if not t3.get("deliverable", False):
                raise ToolExecutionError(t3.get("reason", "Delivery unavailable for the requested date/location."), retryable=False)
            args["product_id"] = t1["products"][0]["product_id"]
            args["delivery_fee"] = t3["delivery_fee"]

        elif tool == "create_order":
            t1 = task_map["T1"].result or {}
            t4 = task_map["T4"].result or {}
            args["product_id"] = t1["products"][0]["product_id"]
            args["total_amount"] = t4["total_amount"]

        elif tool == "verify_order":
            if "T5" in task_map and task_map["T5"].result:
                args["order_id"] = task_map["T5"].result["order_id"]

        return args

    async def chat(self, *, session_id: str, user_id: str, message: str) -> ExecutionRecord:
        """Conversational entrypoint handling short-term memory, missing info, and inline confirmations."""
        state = self.memory.get_state(session_id, user_id)
        low = message.strip().lower()

        if state.active_execution_id:
            active_exec = self.store.get_execution(state.active_execution_id)
            if active_exec and active_exec.status == ExecutionStatus.WAITING_FOR_APPROVAL:
                if low in CONFIRM_WORDS:
                    state.add_turn("user", message)
                    res = await self.confirm(active_exec.execution_id, user_id)
                    state.add_turn("assistant", res.response_text)
                    if res.status in {ExecutionStatus.COMPLETED, ExecutionStatus.CANCELLED}:
                        self.memory.reset_intent(session_id, user_id)
                    return res
                if low in REJECT_WORDS:
                    state.add_turn("user", message)
                    res = await self.cancel(active_exec.execution_id, user_id)
                    state.add_turn("assistant", res.response_text)
                    self.memory.reset_intent(session_id, user_id)
                    return res

        return await self.execute(user_id=user_id, message=message, session_id=session_id)

    async def execute(self, *, user_id: str, message: str, session_id: str | None = None, confirmed: bool = False) -> ExecutionRecord:
        """Run the full 16-stage execution lifecycle."""
        sid = session_id or f"sess-{uuid.uuid4().hex[:8]}"
        exec_id = f"EXEC-{uuid.uuid4().hex[:8].upper()}"
        record = ExecutionRecord(
            execution_id=exec_id,
            session_id=sid,
            user_id=user_id,
            user_message=message,
            confirmed=confirmed,
        )
        self.store.save_execution(record)
        state = self.memory.get_state(sid, user_id)
        state.add_turn("user", message)

        # Stage 1 & 2: RECEIVE_REQUEST -> INPUT_VALIDATION
        record.record_stage(LifecycleStage.RECEIVE_REQUEST)
        record.record_stage(LifecycleStage.INPUT_VALIDATION)
        try:
            clean_msg = self.guardrails.validate_input(user_id, message)
        except (ValidationError, GuardrailViolationError) as exc:
            return self._fail_execution(record, state, str(exc))

        # Stage 3: INTENT_CLASSIFICATION (with bounded planning loop guard)
        record.record_stage(LifecycleStage.INTENT_CLASSIFICATION)
        try:
            nlu = await self.classifier.classify(
                message=clean_msg,
                current_intent=state.active_intent,
                current_entities=state.entities,
                pending_missing_fields=state.pending_missing_fields,
                reference_date_iso=self.context_mgr.current_date_iso(),
                timezone_name=self.settings.timezone,
            )
        except PlanningError as exc:
            return self._fail_execution(record, state, f"Planning error: {exc}")

        intent = nlu["intent"]
        record.intent = intent
        if intent == "unsupported":
            record.status = ExecutionStatus.COMPLETED
            record.record_stage(LifecycleStage.USER_RESPONSE)
            record.response_text = (
                "I can help you with Clinic Appointment Booking (find doctors, book/reschedule/cancel appointments) "
                "or Florist Ordering (search flowers, check stock/delivery, place/cancel orders). "
                "Please let me know how I can assist you."
            )
            state.add_turn("assistant", record.response_text)
            return record

        # Stage 4: CONTEXT_EXTRACTION
        record.record_stage(LifecycleStage.CONTEXT_EXTRACTION)
        merged_entities = self.context_mgr.merge_entities(state, intent, nlu["entities"])

        # Stage 5 & 6: TASK_DECOMPOSITION -> EXECUTION_PLAN_GENERATION
        record.record_stage(LifecycleStage.TASK_DECOMPOSITION)
        plan = TaskDecomposer.decompose(intent, merged_entities, user_id=user_id)
        record.record_stage(LifecycleStage.EXECUTION_PLAN_GENERATION)

        # Stage 7: PLAN_VALIDATION
        record.record_stage(LifecycleStage.PLAN_VALIDATION)
        try:
            self.planner.validate(plan)
        except (PlanningError, ToolNotFoundError) as exc:
            return self._fail_execution(record, state, str(exc))

        record.plan = plan
        record.tasks = plan.tasks

        # Stage 8: MISSING_INFORMATION_CHECK
        record.record_stage(LifecycleStage.MISSING_INFORMATION_CHECK)
        missing = self.context_mgr.detect_missing_fields(intent, merged_entities)
        if missing:
            plan.missing_fields = missing
            state.pending_missing_fields = missing
            state.active_execution_id = exec_id
            record.record_stage(LifecycleStage.ASK_USER)
            for t in record.tasks:
                TaskStateMachine.transition(t, TaskStatus.WAITING_FOR_USER)
            record.status = ExecutionStatus.WAITING_FOR_USER
            record.pending_prompt = self.context_mgr.format_missing_question(missing)
            record.response_text = record.pending_prompt
            record.record_stage(LifecycleStage.USER_RESPONSE)
            state.add_turn("assistant", record.response_text)
            self.logger.log("execution_waiting_for_user", execution_id=exec_id, missing=missing)
            return record

        state.pending_missing_fields = []
        state.active_execution_id = exec_id

        # Stages 9-14: GUARDRAILS -> TOOL_SELECTION -> DETERMINISTIC_EXECUTION -> RESULT_VALIDATION -> RECOVERY
        return await self._run_execution_stages(record, state)

    async def _run_execution_stages(self, record: ExecutionRecord, state: Any) -> ExecutionRecord:
        record.record_stage(LifecycleStage.GUARDRAILS_VALIDATION)
        record.record_stage(LifecycleStage.TOOL_SELECTION)
        record.record_stage(LifecycleStage.DETERMINISTIC_EXECUTION)

        await self.engine.execute_plan(record, resolver=self._resolve_task_inputs)

        record.record_stage(LifecycleStage.RESULT_VALIDATION)
        if any(t.status == TaskStatus.FAILED for t in record.tasks):
            record.record_stage(LifecycleStage.ERROR_RECOVERY)
            record.status = ExecutionStatus.FAILED
            record.response_text = ResponseGenerator.build_final_response(record)
            record.record_stage(LifecycleStage.USER_RESPONSE)
            state.add_turn("assistant", record.response_text)
            return record

        if any(t.status == TaskStatus.WAITING_FOR_APPROVAL for t in record.tasks):
            record.status = ExecutionStatus.WAITING_FOR_APPROVAL
            record.pending_prompt = ResponseGenerator.build_approval_prompt(record)
            record.response_text = record.pending_prompt
            record.record_stage(LifecycleStage.USER_RESPONSE)
            state.add_turn("assistant", record.response_text)
            self.logger.log("execution_waiting_for_approval", execution_id=record.execution_id, intent=record.intent)
            return record

        record.record_stage(LifecycleStage.FINAL_VERIFICATION)
        raw_reply = ResponseGenerator.build_final_response(record)
        record.response_text = self.guardrails.validate_output(record, raw_reply)
        record.status = ExecutionStatus.COMPLETED
        record.record_stage(LifecycleStage.USER_RESPONSE)
        state.add_turn("assistant", record.response_text)
        self.logger.log("execution_completed", execution_id=record.execution_id, intent=record.intent)
        return record

    async def confirm(self, execution_id: str, user_id: str) -> ExecutionRecord:
        """Grant explicit confirmation and resume waiting sensitive tasks."""
        record = self.store.get_execution(execution_id)
        if not record:
            raise ValidationError(f"Execution '{execution_id}' not found.")
        if record.user_id != user_id:
            raise GuardrailViolationError("Unauthorized: cannot confirm another user's execution.")
        if record.status != ExecutionStatus.WAITING_FOR_APPROVAL:
            raise ValidationError(f"Execution '{execution_id}' is not awaiting approval (status: {record.status.value}).")

        record.confirmed = True
        record.pending_prompt = None
        state = self.memory.get_state(record.session_id, user_id)
        return await self._run_execution_stages(record, state)

    async def cancel(self, execution_id: str, user_id: str) -> ExecutionRecord:
        """Cancel an execution that is waiting for input or approval."""
        record = self.store.get_execution(execution_id)
        if not record:
            raise ValidationError(f"Execution '{execution_id}' not found.")
        if record.user_id != user_id:
            raise GuardrailViolationError("Unauthorized: cannot cancel another user's execution.")

        for t in record.tasks:
            if t.status in {TaskStatus.PENDING, TaskStatus.READY, TaskStatus.WAITING_FOR_USER, TaskStatus.WAITING_FOR_APPROVAL}:
                TaskStateMachine.transition(t, TaskStatus.CANCELLED)
        record.status = ExecutionStatus.CANCELLED
        record.pending_prompt = None
        record.response_text = "Request cancelled. No booking or order was created."
        record.record_stage(LifecycleStage.USER_RESPONSE)
        self.logger.log("execution_cancelled", execution_id=execution_id, user_id=user_id)
        return record

    def _fail_execution(self, record: ExecutionRecord, state: Any, error_msg: str) -> ExecutionRecord:
        record.status = ExecutionStatus.FAILED
        record.error = error_msg
        record.response_text = error_msg
        record.record_stage(LifecycleStage.USER_RESPONSE)
        state.add_turn("assistant", error_msg)
        self.logger.log("execution_failed", execution_id=record.execution_id, error=error_msg)
        return record
