"""Unit tests for Intelligence Layer: intent, entities, relative dates, task decomposition, and planner."""

from __future__ import annotations

import asyncio
import unittest
from datetime import date, timedelta

from app.agent.context_manager import ContextManager
from app.agent.intent_classifier import IntentClassifier
from app.agent.planner import PlanValidator
from app.agent.task_decomposer import TaskDecomposer
from app.core.exceptions import PlanningError, ToolNotFoundError
from app.integrations.llm.heuristic_provider import HeuristicLLMProvider, resolve_date_from_text
from app.models.execution import ExecutionPlan
from app.models.task import TaskSpec
from app.tools.common.get_current_datetime import GetCurrentDatetimeTool
from app.tools.registry import ToolRegistry


class TestIntelligenceUnit(unittest.TestCase):
    def test_relative_date_resolution(self) -> None:
        ref = date(2026, 12, 15)
        self.assertEqual(resolve_date_from_text("tomorrow afternoon", ref), "2026-12-16")
        self.assertEqual(resolve_date_from_text("day after tomorrow", ref), "2026-12-17")
        self.assertEqual(resolve_date_from_text("today", ref), "2026-12-15")
        self.assertEqual(resolve_date_from_text("next monday", ref), (ref + timedelta(days=6)).isoformat())

    def test_intent_and_entity_extraction(self) -> None:
        classifier = IntentClassifier(HeuristicLLMProvider())
        res = asyncio.run(
            classifier.classify(
                message="My name is Priya, phone 9876543210. Book a dermatologist appointment tomorrow afternoon.",
                current_intent=None,
                current_entities={},
                pending_missing_fields=[],
                reference_date_iso="2026-12-15",
                timezone_name="Asia/Kolkata",
            )
        )
        self.assertEqual(res["intent"], "clinic_appointment_booking")
        self.assertEqual(res["entities"]["specialization"], "dermatology")
        self.assertEqual(res["entities"]["date"], "2026-12-16")
        self.assertEqual(res["entities"]["time_preference"], "afternoon")
        self.assertEqual(res["entities"]["patient_name"], "Priya")

    def test_task_decomposition_dependencies(self) -> None:
        plan = TaskDecomposer.decompose(
            "clinic_appointment_booking",
            {"specialization": "dermatology", "date": "2026-12-16", "patient_name": "Priya", "contact": "9876543210"},
            user_id="u1",
        )
        self.assertEqual([t.task_id for t in plan.tasks], ["T1", "T2", "T3", "T4", "T5"])
        self.assertTrue(plan.tasks[3].requires_confirmation)
        self.assertEqual(plan.tasks[4].dependencies, ["T4"])

    def test_plan_validator_detects_cycles_and_unregistered_tools(self) -> None:
        reg = ToolRegistry()
        reg.register(GetCurrentDatetimeTool())
        validator = PlanValidator(reg)

        cyclic = ExecutionPlan(
            intent="test",
            tasks=[
                TaskSpec("T1", "a", "a", "get_current_datetime", dependencies=["T2"]),
                TaskSpec("T2", "b", "b", "get_current_datetime", dependencies=["T1"]),
            ],
        )
        with self.assertRaises(PlanningError):
            validator.validate(cyclic)

        unknown_tool = ExecutionPlan(
            intent="test",
            tasks=[TaskSpec("T1", "x", "x", "evil_shell_tool")],
        )
        with self.assertRaises(ToolNotFoundError):
            validator.validate(unknown_tool)

    def test_missing_information_detection(self) -> None:
        missing = ContextManager.detect_missing_fields(
            "clinic_appointment_booking",
            {"specialization": "dermatology", "date": "2026-12-16", "time_preference": "afternoon"},
        )
        self.assertEqual(missing, ["patient_name", "contact"])
