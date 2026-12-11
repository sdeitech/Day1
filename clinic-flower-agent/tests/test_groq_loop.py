"""Groq runtime tests with a scripted stand-in for the Groq API (no key, no network)."""

from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace as NS

from agent import ApprovalDecision
from agent.config import Settings
from agent.groq_runtime import GroqClinicFlowerAgent
from agent.services import Clock, build_services
from tests.test_tools import FIXED_NOW, USER


def call(id_, name, args):
    raw = args if isinstance(args, str) else json.dumps(args)
    return NS(id=id_, type="function", function=NS(name=name, arguments=raw))


def reply(content=None, tool_calls=None, finish="stop"):
    msg = NS(content=content, tool_calls=tool_calls)
    return NS(choices=[NS(message=msg, finish_reason="tool_calls" if tool_calls else finish)],
              usage=NS(prompt_tokens=50, completion_tokens=10))


class FakeGroq:
    def __init__(self, script):
        self.script = list(script)
        self.calls = []
        self.chat = NS(completions=self)

    def create(self, **kwargs):
        self.calls.append({**kwargs, "messages": [dict(m) for m in kwargs["messages"]]})
        item = self.script.pop(0)
        if isinstance(item, Exception):
            raise item
        return item


class GroqLoopTests(unittest.TestCase):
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
        client = FakeGroq(script)
        return GroqClinicFlowerAgent(self.settings, self.services, approver, client=client), client

    def test_parallel_calls_then_gated_booking(self):
        slot = self.services.clinic.get_available_slots("DR102", "2026-12-12")["slots"][0]["slot_id"]
        script = [
            reply(tool_calls=[call("a", "search_doctors", {"specialization": "dermatology"}),
                              call("b", "search_flowers", {"occasion": "birthday", "max_price": 1500})]),
            reply(tool_calls=[call("c", "book_appointment", {"doctor_id": "DR102", "slot_id": slot,
                                                            "patient": {"name": "Asha", "phone": "+91-9"}})]),
            reply("Booked with Dr. Vikram Shetty."),
        ]
        agent, client = self.agent(script)
        result = agent.chat("Dermatologist tomorrow and birthday flowers.")

        self.assertEqual(result.text, "Booked with Dr. Vikram Shetty.")
        self.assertEqual(self.approvals, ["book_appointment"])
        self.assertEqual(self.services.clinic.get_appointment_details(USER, status="upcoming")["count"], 1)
        # OpenAI-style history: assistant tool_calls followed by one tool message per call, in order
        msgs = client.calls[1]["messages"]
        self.assertEqual(msgs[0]["role"], "system")
        self.assertEqual([m["role"] for m in msgs[-3:]], ["assistant", "tool", "tool"])
        self.assertEqual([m["tool_call_id"] for m in msgs[-2:]], ["a", "b"])
        first = client.calls[0]
        self.assertEqual(first["tool_choice"], "auto")
        self.assertEqual(len(first["tools"]), 20)

    def test_malformed_arguments_are_returned_as_error(self):
        script = [reply(tool_calls=[call("x", "search_doctors", "{not json")]), reply("Let me try again.")]
        agent, client = self.agent(script)
        agent.chat("find a doctor")
        tool_msg = client.calls[1]["messages"][-1]
        self.assertEqual(json.loads(tool_msg["content"])["error"]["code"], "invalid_json")

    def test_tool_use_failed_is_retried(self):
        script = [Exception("Error code: 400 - {'error': {'code': 'tool_use_failed'}}"), reply("Hello!")]
        agent, client = self.agent(script)
        self.assertEqual(agent.chat("hi").text, "Hello!")
        self.assertEqual(len(client.calls), 2)

    def test_failure_slot_taken_recovers(self):
        slots = self.services.clinic.get_available_slots("DR102", "2026-12-12")["slots"]
        taken, other = slots[0]["slot_id"], slots[1]["slot_id"]
        self.services.clinic.book_appointment("other_patient", "DR102", taken, {"name": "X", "phone": "1"})
        patient = {"name": "Asha", "phone": "+91-9"}
        script = [
            reply(tool_calls=[call("b1", "book_appointment", {"doctor_id": "DR102", "slot_id": taken,
                                                             "patient": patient})]),
            reply(tool_calls=[call("s", "get_available_slots", {"doctor_id": "DR102", "date": "2026-12-12"})]),
            reply(tool_calls=[call("b2", "book_appointment", {"doctor_id": "DR102", "slot_id": other,
                                                             "patient": patient})]),
            reply("That slot was taken, so I booked the next one."),
        ]
        agent, client = self.agent(script)
        agent.chat("Book Dr. Shetty's first slot tomorrow.")
        err = json.loads(client.calls[1]["messages"][-1]["content"])
        self.assertEqual(err["error"]["code"], "slot_unavailable")
        self.assertEqual(self.services.clinic.get_appointment_details(USER, status="upcoming")["count"], 1)

    def test_null_optional_fields_are_accepted_and_stripped(self):
        """Live finding: open models send null for unused optional fields (pincode, instructions)."""
        from agent.groq_runtime import groq_tools
        checkout = next(t for t in groq_tools() if t["function"]["name"] == "checkout_order")["function"]
        delivery = checkout["parameters"]["properties"]["delivery"]
        self.assertEqual(delivery["properties"]["pincode"]["type"], ["string", "null"])
        self.assertEqual(delivery["properties"]["address"]["type"], "string")  # required stays strict
        self.assertEqual(delivery["properties"]["instructions"]["type"], ["string", "null"])

        self.services.flourish.add_to_cart(USER, "FL002", 1)
        script = [
            reply(tool_calls=[call("c", "checkout_order", {
                "recipient": {"name": "Riya", "phone": "+91-1"},
                "delivery": {"address": "5 Lavelle Rd", "city": "Bengaluru", "date": "2026-12-12",
                             "slot": "evening", "pincode": None, "instructions": None},
                "gift_message": None, "payment_method": "saved_card"})]),
            reply("Order placed."),
        ]
        agent, client = self.agent(script)
        agent.chat("order it")
        result = json.loads(client.calls[1]["messages"][-1]["content"])
        self.assertIn("order_id", result)
        self.assertNotIn("pincode", result["delivery"])

    def test_rate_limit_waits_then_succeeds(self):
        """Live finding: free tier is 8K tokens/minute; wait as long as Groq asks, then continue."""
        class RateLimited(Exception):
            status_code = 429
            response = NS(headers={"retry-after": "12"})
        slept = []
        client = FakeGroq([RateLimited("rate limit"), reply("Hello!")])
        agent = GroqClinicFlowerAgent(self.settings, self.services, lambda r: ApprovalDecision(True),
                                      client=client, sleep=slept.append)
        self.assertEqual(agent.chat("hi").text, "Hello!")
        self.assertEqual(slept, [13.0])

    def test_daily_quota_switches_to_fallback_model(self):
        """Live finding: the free daily quota (TPD) ran out; waiting minutes would stall the chat."""
        class DailyLimit(Exception):
            status_code = 429
            response = NS(headers={})
        msg = "Rate limit ... tokens per day (TPD) ... Please try again in 17m29.328s. Need more tokens?"
        slept = []
        client = FakeGroq([DailyLimit(msg), reply("Hello!")])
        agent = GroqClinicFlowerAgent(self.settings, self.services, lambda r: ApprovalDecision(True),
                                      client=client, sleep=slept.append, model="openai/gpt-oss-120b")
        self.assertEqual(agent.chat("hi").text, "Hello!")
        self.assertEqual(slept, [])
        self.assertEqual([c["model"] for c in client.calls], ["openai/gpt-oss-120b", "openai/gpt-oss-20b"])

        # fallback also used up: fail fast with the provider error instead of waiting
        client2 = FakeGroq([DailyLimit(msg), DailyLimit(msg)])
        agent2 = GroqClinicFlowerAgent(self.settings, self.services, lambda r: ApprovalDecision(True),
                                       client=client2, sleep=slept.append)
        with self.assertRaises(DailyLimit):
            agent2.chat("hi")
        self.assertEqual(slept, [])
        self.assertEqual(len(agent2.messages), 1)  # turn rolled back

    def test_turn_starts_with_date_and_location_context(self):
        """Saves the model 2-3 tool calls per turn (each one costs rate-limit budget on the free tier)."""
        agent, client = self.agent([reply("Hi!")])
        agent.chat("hello")
        system = client.calls[0]["messages"][0]["content"]
        self.assertIn("Now: Friday 2026-12-11 10:00", system)
        self.assertIn("MG Road", system)

    def test_old_tool_results_are_shortened(self):
        script = [reply(tool_calls=[call("a", "search_doctors", {})]), reply("Here are doctors."),
                  reply("ok")]
        agent, client = self.agent(script)
        agent.chat("list all doctors")
        agent.chat("thanks")
        current_turn_tool = client.calls[1]["messages"][-1]["content"]
        later_view = next(m for m in client.calls[2]["messages"] if m["role"] == "tool")["content"]
        self.assertGreater(len(current_turn_tool), 2000)          # full data while it's being used
        self.assertLess(len(later_view), 700)                     # shortened in later turns
        self.assertGreater(len(agent.messages[3]["content"]), 2000)  # stored history stays complete

    def test_api_error_rolls_back_turn(self):
        agent, _ = self.agent([reply("first"), RuntimeError("network down")])
        agent.chat("one")
        with self.assertRaises(RuntimeError):
            agent.chat("two")
        self.assertEqual([m["role"] for m in agent.messages], ["system", "user", "assistant"])


if __name__ == "__main__":
    unittest.main()
