"""Central orchestrator. For each message:

    understand (intent_detector) -> decide (decision_engine) -> plan (planner)
    -> clarify / look up / search / confirm / execute (execution_manager) -> respond (response_generator)

It never talks to an external API directly, only through these modules."""
from __future__ import annotations

import logging

from app.llm.base_provider import LLMError, LLMProvider
from app.memory.context_manager import ContextManager
from app.memory.conversation_memory import Conversation, ConversationMemory
from app.memory.task_state import ExecutionStatus, TaskState
from app.validators.request_validator import ChatRequest
from app.validators.response_validator import AgentResponse, is_verified_booking

from .decision_engine import Decision, decide, decide_before_llm
from .execution_manager import ExecutionManager
from .intent_detector import IntentDetector, IntentResult
from .planner import Step, TaskCatalog, TaskType, merge_entities, next_step, select_option
from .response_generator import ResponseGenerator

log = logging.getLogger(__name__)

S = ExecutionStatus


class Orchestrator:
    def __init__(self, *, models, memory: ConversationMemory, store, execution: ExecutionManager,
                 catalog: TaskCatalog, context: ContextManager):
        self.models = models
        self.memory = memory
        self.store = store
        self.execution = execution
        self.catalog = catalog
        self.context = context
        self.intents = IntentDetector(catalog, context)
        self.write = ResponseGenerator(context, store)

    # ================================================================ entry points

    def handle_chat(self, req: ChatRequest) -> AgentResponse:
        conv = self.memory.get(req.conversation_id, req.user_id) if req.conversation_id else self.memory.create(req.user_id)
        with self.store.lock(f"conv:{conv.conversation_id}"):  # one message at a time per conversation
            conv = self.memory.get(conv.conversation_id, req.user_id)
            self.memory.add_message(conv, "user", req.message)
            return self._handle(conv, req.message, req.llm_provider)

    def execute_task(self, conversation_id: str, task_id: str, user_id: str, confirm: bool) -> AgentResponse:
        with self.store.lock(f"conv:{conversation_id}"):
            conv = self.memory.get(conversation_id, user_id)
            task = self.memory.get_task(task_id, user_id)
            if task.conversation_id != conversation_id:
                raise PermissionError("Task does not belong to this conversation")
            return self._confirm(conv, task, confirm)

    def task_status(self, task_id: str, user_id: str) -> dict:
        return self.memory.get_task(task_id, user_id).model_dump(mode="json", exclude={"tool_results"})

    # ================================================================ one chat turn

    def _handle(self, conv: Conversation, message: str, provider: str | None) -> AgentResponse:
        task = self.memory.active_task(conv)

        quick = decide_before_llm(task, message)
        if quick:
            return self._confirm(conv, task, confirm=quick == Decision.EXECUTE)

        try:
            llm = self.models.get(provider)
            det = self.intents.detect(llm, message, self.context.history(conv)[:-1], task)
        except LLMError as e:
            log.error("Intent detection failed: %s", e)
            return self._reply(conv, task, S.FAILED, self.write.LLM_DOWN)

        new_type = self.catalog.get(det.intent)
        decision = decide(task, det, new_type, message)

        if decision == Decision.CANCEL_TASK:
            self._finish(conv, task, S.CANCELLED)
            return self._reply(conv, task, S.CANCELLED, self.write.CANCELLED)

        if decision == Decision.ASK_EXPLICIT_YES:
            return self._reply(conv, task, S.CONFIRMATION_REQUIRED, self.write.SAY_YES, requires_confirmation=True)

        if decision == Decision.CONTINUE_TASK:
            if task.intent == "booking_unspecified" and new_type.kind == "booking":
                task.intent, task.category = det.intent, new_type.kind  # "a booking" became "a restaurant booking"
            return self._advance(conv, task, det, llm, message)

        if decision == Decision.SIDE_QUESTION:
            reply = self._start(conv, det, new_type, llm, message, make_active=False)
            resume = self.catalog.get(task.intent)
            reply.response += f"\n\nShall we continue with {resume.label}? {task.pending_question or ''}".rstrip()
            conv.messages[-1].content = reply.response
            self.memory.save(conv)
            return reply

        # NEW_TASK
        if task:
            self._finish(conv, task, S.CANCELLED)
        return self._start(conv, det, new_type, llm, message)

    def _start(self, conv, det: IntentResult, task_type: TaskType, llm, message, make_active=True) -> AgentResponse:
        if task_type.kind == "general":
            return self._answer_question(conv, det, llm)
        if task_type.kind == "unavailable":
            return self._reply(conv, None, S.COMPLETED, self.write.not_available(task_type, self.catalog), intent=det.intent)
        task = TaskState(conversation_id=conv.conversation_id, user_id=conv.user_id, intent=task_type.intent,
                         category=task_type.kind)
        conv.task_ids.append(task.task_id)
        if make_active:
            conv.active_task_id = task.task_id
        return self._advance(conv, task, det, llm, message)

    # ================================================================ open questions

    def _answer_question(self, conv, det: IntentResult, llm: LLMProvider) -> AgentResponse:
        try:
            text = self.write.general_answer(llm, self.context.history(conv))
            return self._reply(conv, None, S.COMPLETED, text, intent=det.intent)
        except LLMError:
            return self._reply(conv, None, S.FAILED, self.write.ANSWER_FAILED, intent=det.intent)

    # ================================================================ tasks: plan the next step and do it

    def _advance(self, conv, task: TaskState, det: IntentResult, llm: LLMProvider, message: str) -> AgentResponse:
        task_type = self.catalog.get(task.intent)
        merge_entities(task, task_type, det.entities, self.context.tz)

        if task_type.kind == "clarify":
            return self._ask(conv, task, self.write.what_to_book(self.catalog))

        if task.options and not task.selected_option:
            select_option(task, det.selected_option_id, message)

        step, field = next_step(task, task_type)

        if step == Step.ASK_FIELD:
            error = task.field_errors.get(field.name)
            question = f"Sorry, {error}. {field.question}" if error else field.question
            return self._ask(conv, task, question, missing=[f.name for f in task_type.missing(task.collected)])

        if step == Step.RUN_INFO_TOOL:
            result = self.execution.lookup(task, task_type)
            if not result.success and "not found" in (result.error or "").lower():
                first = task_type.fields[0]
                task.collected.pop(first.name, None)
                return self._ask(conv, task, f"{self.write.NOT_FOUND} {first.question}", tool_used=result.tool)
            if not result.success:
                self._finish(conv, task, S.FAILED, error=result.error)
                text = self.write.not_configured(task_type) if "not configured" in (result.error or "") else self.write.PROVIDER_DOWN
                return self._reply(conv, task, S.FAILED, text, tool_used=result.tool, data={"error": result.error})
            task.result = result.data
            self._finish(conv, task, S.COMPLETED)
            sources = [self._source(result)] + [  # news: link every article used
                {"title": a["title"], "url": a["url"], "tool": result.tool} for a in result.data.get("articles", [])]
            return self._reply(conv, task, S.COMPLETED, self.write.live_data_answer(result), tool_used=result.tool,
                               data=result.data, sources=sources)

        if step == Step.SEARCH_OPTIONS:
            result = self.execution.search(task, task_type)
            if not result.success:  # keep the task open so the user can try again
                return self._reply(conv, task, S.FAILED, self.write.PROVIDER_DOWN, tool_used=result.tool, data={"error": result.error})
            if not result.data.get("options"):
                retry = task_type.field("time") if task_type.field("time").required else task_type.field("date")
                task.collected.pop(retry.name, None)
                return self._ask(conv, task, f"{self.write.NO_AVAILABILITY} {retry.question}", tool_used=result.tool)
            task.options = result.data["options"]
            return self._ask(conv, task, self.write.options(task_type, task.options, result.data.get("sandbox", False)),
                             tool_used=result.tool, options=task.options)

        if step == Step.ASK_SELECTION:
            text = self.write.options(task_type, task.options, sandbox=False, prefix="I didn't catch which option you'd like. ")
            return self._ask(conv, task, text, options=task.options)

        # Step.REQUEST_CONFIRMATION
        summary = task_type.summarize(task.collected, task.selected_option)
        task.status = S.CONFIRMATION_REQUIRED
        task.pending_question = self.write.confirm_booking(summary)
        return self._reply(conv, task, S.CONFIRMATION_REQUIRED, task.pending_question, requires_confirmation=True,
                           data={"summary": summary, "selected_option": task.selected_option, "details": task.collected})

    # ================================================================ confirmation and execution

    def _confirm(self, conv, task: TaskState, confirm: bool) -> AgentResponse:
        with self.store.lock(f"task:{task.task_id}"):
            task = self.memory.get_task(task.task_id, task.user_id)  # fresh copy under the lock
            task_type = self.catalog.get(task.intent)

            if task.status == S.COMPLETED and task.result:  # already booked: report it, don't book again
                return self._reply(conv, task, S.COMPLETED, f"This was already completed. Confirmation ID: "
                                   f"{task.result.get('confirmation_id')}.", tool_used=task_type.book_tool, data=task.result)
            if task.status != S.CONFIRMATION_REQUIRED or task_type.kind != "booking":
                return self._reply(conv, task, S.FAILED, self.write.NOT_AWAITING)
            if not confirm:
                self._finish(conv, task, S.CANCELLED)
                return self._reply(conv, task, S.CANCELLED, self.write.DECLINED)

            result = self.execution.book(task, task_type)
            if result.success and is_verified_booking(result.data):
                task.result = result.data
                self._finish(conv, task, S.COMPLETED)
                summary = task_type.summarize(task.collected, task.selected_option)
                return self._reply(conv, task, S.COMPLETED, self.write.booked(summary, result.data), tool_used=result.tool,
                                   data=result.data, sources=[self._source(result)])

            self._finish(conv, task, S.FAILED, error=result.error)
            return self._reply(conv, task, S.FAILED, self.write.BOOKING_NOT_CONFIRMED, tool_used=result.tool,
                               data={"error": result.error})

    # ================================================================ helpers

    @staticmethod
    def _source(result) -> dict:
        return {"provider": result.data.get("provider"), "tool": result.tool, "retrieved_at": result.retrieved_at.isoformat()}

    def _finish(self, conv, task: TaskState, status: S, error: str | None = None) -> None:
        task.status, task.error, task.pending_question = status, error, None
        if conv.active_task_id == task.task_id:
            conv.active_task_id = None

    def _ask(self, conv, task: TaskState, question: str, **kw) -> AgentResponse:
        """Ask the user for something (a detail, or a choice) and wait for the answer."""
        task.status = S.CLARIFICATION_REQUIRED
        task.pending_question = question
        return self._reply(conv, task, S.CLARIFICATION_REQUIRED, question, requires_clarification=True, **kw)

    def _reply(self, conv, task: TaskState | None, status: S, text: str, *, intent=None, tool_used=None,
               requires_clarification=False, requires_confirmation=False, options=None, data=None, sources=None,
               missing=None) -> AgentResponse:
        """Save state and build the API response. Does not change the task's status."""
        if task is not None:
            self.memory.save_task(task)
        self.memory.add_message(conv, "assistant", text)
        self.memory.save(conv)
        return AgentResponse(
            success=status != S.FAILED,
            conversation_id=conv.conversation_id,
            task_id=task.task_id if task else None,
            intent=intent or (task.intent if task else None),
            requires_clarification=requires_clarification,
            requires_confirmation=requires_confirmation,
            tool_used=tool_used,
            execution_status=status,
            response=text,
            missing_fields=missing or [],
            options=options or [],
            data=data or {},
            sources=sources or [],
        )
