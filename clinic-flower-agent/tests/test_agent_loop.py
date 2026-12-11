"""Tests for the orchestration loop with a scripted stand-in for the Claude API (no network)."""

from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace as NS

from agent import ApprovalDecision, ClinicFlowerAgent
from agent.config import Settings
from agent.services import Clock, build_services
from tests.test_tools import FIXED_NOW, USER


def text(t):
    return NS(type="text", text=t)


def tool(id_, name, input_):
    return NS(type="tool_use", id=id_, name=name, input=input_)


def response(stop_reason, *content):
    return NS(stop_reason=stop_reason, content=list(content), stop_details=None,
              usage=NS(input_tokens=100, output_tokens=20, cache_read_input_tokens=0, cache_creation_input_tokens=0))


class FakeMessages:
    def __init__(self, script):
        self.script = list(script)
        self.calls = []

    def create(self, **kwargs):
        # snapshot: the agent mutates its message list after the call
        self.calls.append({**kwargs, "messages": list(kwargs["messages"])})
        item = self.script.pop(0)
        return item(kwargs) if callable(item) else item


class FakeClient:
    def __init__(self, script):
        self.messages = FakeMessages(script)
        self.beta = NS(messages=self.messages)


class AgentLoopTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.settings = Settings(state_dir=Path(self.tmp.name), user_id=USER, tool_retry_base_delay=0)
        self.services = build_services(self.settings, clock=Clock("Asia/Kolkata", FIXED_NOW))
        self.approvals = []

    def tearDown(self):
        self.tmp.cleanup()

    def agent(self, script, approve=True):
        def approver(req):
            self.approvals.append(req.tool_name)
            return ApprovalDecision(approve)
        client = FakeClient(script)
        return ClinicFlowerAgent(self.settings, self.services, approver, client=client), client

    def test_parallel_tasks_then_gated_booking(self):
        slot = self.services.clinic.get_available_slots("DR102", "2026-12-12")["slots"][0]["slot_id"]
        script = [
            response("tool_use", text("I'll look for dermatologists and birthday flowers."),
                     tool("t1", "search_doctors", {"specialization": "dermatology"}),
                     tool("t2", "search_flowers", {"occasion": "birthday", "max_price": 1500}),
                     tool("t3", "get_current_datetime", {})),
            response("tool_use", tool("t4", "book_appointment", {
                "doctor_id": "DR102", "slot_id": slot, "patient": {"name": "Asha", "phone": "+91-9"}})),
            response("end_turn", text("Booked with Dr. Vikram Shetty. Which bouquet would you like?")),
        ]
        agent, client = self.agent(script)
        result = agent.chat("Book a dermatologist tomorrow and send my friend birthday flowers.")

        self.assertEqual(result.stop_reason, "end_turn")
        self.assertIn("Booked", result.text)
        self.assertEqual(self.approvals, ["book_appointment"])
        self.assertEqual([r.name for r in result.tool_calls],
                         ["search_doctors", "search_flowers", "get_current_datetime", "book_appointment"])

        # All three parallel results come back in ONE user message, in the model's order.
        second_call_msgs = client.messages.calls[1]["messages"]
        tool_results = second_call_msgs[-1]["content"]
        self.assertEqual([r["tool_use_id"] for r in tool_results], ["t1", "t2", "t3"])
        self.assertFalse(any(r.get("is_error") for r in tool_results))

        # Request shape: fallbacks beta, effort, cached system prompt, all tools.
        first = client.messages.calls[0]
        self.assertEqual(first["model"], "claude-opus-5-5")
        self.assertEqual(first["fallbacks"], "default")
        self.assertIn("server-side-fallback-2026-07-01", first["betas"])
        self.assertEqual(first["output_config"], {"effort": "medium"})
        self.assertEqual(first["system"][0]["cache_control"], {"type": "ephemeral"})
        self.assertNotIn("tool_choice", first)

        appts = self.services.clinic.get_appointment_details(USER, status="upcoming")
        self.assertEqual(appts["count"], 1)

    def test_declined_action_is_reported_to_model(self):
        self.services.flourish.add_to_cart(USER, "FL002", 1)
        script = [
            response("tool_use", tool("c1", "checkout_order", {
                "recipient": {"name": "Riya", "phone": "+91-1"},
                "delivery": {"address": "5 Lavelle Rd", "city": "Bengaluru", "date": "2026-12-12", "slot": "morning"},
                "payment_method": "saved_card"})),
            response("end_turn", text("No problem, I haven't placed the order.")),
        ]
        agent, client = self.agent(script, approve=False)
        result = agent.chat("Go ahead and order it.")
        last_results = client.messages.calls[1]["messages"][-1]["content"]
        self.assertTrue(last_results[0]["is_error"])
        self.assertEqual(json.loads(last_results[0]["content"])["error"]["code"], "user_declined")
        self.assertTrue(self.services.flourish.get_cart_details(USER)["lines"])
        self.assertIn("haven't placed", result.text)

    def test_refusal_rolls_back_turn_and_conversation_continues(self):
        script = [
            response("tool_use", tool("x1", "get_current_datetime", {})),
            response("refusal"),
            response("end_turn", text("Hello!")),
        ]
        agent, client = self.agent(script)
        r1 = agent.chat("something declined")
        self.assertEqual(r1.stop_reason, "refusal")
        self.assertEqual(agent.messages, [])
        r2 = agent.chat("hi")
        self.assertEqual(r2.text, "Hello!")
        self.assertEqual(len(client.messages.calls[2]["messages"]), 1)

    def test_api_error_rolls_back_turn(self):
        def boom(_):
            raise RuntimeError("network down")
        agent, _ = self.agent([response("end_turn", text("first")), boom])
        agent.chat("one")
        with self.assertRaises(RuntimeError):
            agent.chat("two")
        self.assertEqual([m["role"] for m in agent.messages], ["user", "assistant"])

    def test_iteration_cap(self):
        self.settings = Settings(state_dir=Path(self.tmp.name), user_id=USER, max_iterations=2)
        loop = [response("tool_use", tool(f"l{i}", "get_cart_details", {})) for i in range(2)]
        agent, _ = self.agent(loop)
        result = agent.chat("loop forever")
        self.assertEqual(result.stop_reason, "max_iterations")

    def test_failure_slot_taken_agent_refetches_and_books_another(self):
        """Failure case: the chosen slot is taken by someone else before we book."""
        slots = self.services.clinic.get_available_slots("DR102", "2026-12-12")["slots"]
        taken, alternative = slots[0]["slot_id"], slots[1]["slot_id"]
        self.services.clinic.book_appointment("other_patient", "DR102", taken, {"name": "X", "phone": "1"})
        patient = {"name": "Asha", "phone": "+91-9"}
        script = [
            response("tool_use", tool("b1", "book_appointment", {"doctor_id": "DR102", "slot_id": taken,
                                                                 "patient": patient})),
            response("tool_use", tool("s1", "get_available_slots", {"doctor_id": "DR102", "date": "2026-12-12"})),
            response("tool_use", tool("b2", "book_appointment", {"doctor_id": "DR102", "slot_id": alternative,
                                                                 "patient": patient})),
            response("end_turn", text("That slot was just taken, so I booked the next one.")),
        ]
        agent, client = self.agent(script)
        result = agent.chat("Book the first slot with Dr. Shetty tomorrow.")

        first = client.messages.calls[1]["messages"][-1]["content"][0]
        self.assertTrue(first["is_error"])
        self.assertEqual(json.loads(first["content"])["error"]["code"], "slot_unavailable")
        refreshed = json.loads(client.messages.calls[2]["messages"][-1]["content"][0]["content"])
        self.assertNotIn(taken, [s["slot_id"] for s in refreshed["slots"]])  # stale slot no longer offered
        mine = self.services.clinic.get_appointment_details(USER, status="upcoming")["appointments"]
        self.assertEqual([a["start"][11:16] for a in mine], [alternative[-4:-2] + ":" + alternative[-2:]])
        self.assertEqual(self.approvals, ["book_appointment", "book_appointment"])
        self.assertEqual(result.stop_reason, "end_turn")

    def test_failure_flower_outage_does_not_block_appointment(self):
        """Failure case: Flourish is down; the clinic task must still complete."""
        from agent.services import TransientServiceError

        def down(*a, **k):
            raise TransientServiceError()
        self.services.flourish.search_flowers = down
        slot = self.services.clinic.get_available_slots("DR102", "2026-12-12")["slots"][0]["slot_id"]
        script = [
            response("tool_use", tool("d", "search_doctors", {"specialization": "dermatology"}),
                     tool("f", "search_flowers", {"occasion": "birthday"})),
            response("tool_use", tool("b", "book_appointment", {"doctor_id": "DR102", "slot_id": slot,
                                                                "patient": {"name": "Asha", "phone": "+91-9"}})),
            response("end_turn", text("Booked your appointment. Flourish is temporarily down; I'll retry later.")),
        ]
        agent, client = self.agent(script)
        agent.chat("Dermatologist tomorrow and birthday flowers for my friend.")
        results = {r["tool_use_id"]: r for r in client.messages.calls[1]["messages"][-1]["content"]}
        self.assertFalse(results["d"].get("is_error", False))
        self.assertEqual(json.loads(results["f"]["content"])["error"]["code"], "service_unavailable")
        self.assertEqual(self.services.clinic.get_appointment_details(USER, status="upcoming")["count"], 1)

    def test_saved_preferences_reach_system_prompt(self):
        self.services.common.save_user_preferences(USER, {"patient_phone": "+91-98765"})
        agent, client = self.agent([response("end_turn", text("ok"))])
        agent.chat("hi")
        self.assertIn("+91-98765", client.messages.calls[0]["system"][1]["text"])


if __name__ == "__main__":
    unittest.main()
