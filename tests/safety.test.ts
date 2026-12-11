/**
 * Safety screening tests.   npm test
 *
 * Two halves, and the second matters as much as the first: a screen that fires
 * on "I'm dying to get this fixed" would be worse than no screen at all,
 * because people would learn to work around it.
 */

import { test, describe, afterEach } from "node:test";
import assert from "node:assert/strict";
import { AIMessage, HumanMessage, ToolMessage } from "@langchain/core/messages";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";

import {
  CRISIS_HELPLINE,
  EMERGENCY_NUMBER,
  safetyGuidance,
  screenFreeText,
  screenUserMessage,
} from "../src/agent/deterministic/safety.js";
import { checkToolCall } from "../src/agent/deterministic/guardrails.js";
import { executeTools } from "../src/agent/execution/runTools.js";
import { buildAgent } from "../src/agent/graph.js";
import { setModelOverride } from "../src/agent/intelligence/model.js";
import type { AgentStateType } from "../src/agent/state.js";

const stateOf = (messages: any[], extra: Partial<AgentStateType> = {}): AgentStateType =>
  ({ messages, domain: "clinic", confidence: 0.95, reasoning: "", signals: [], toolSteps: 1, safetyFlag: "none", ...extra }) as AgentStateType;

afterEach(() => setModelOverride(null));

// ── detection ─────────────────────────────────────────────────────────────

describe("emergency detection", () => {
  for (const text of [
    "I have crushing chest pain and can't breathe",
    "my father is unconscious, what do I do",
    "I think I'm having a heart attack",
    "she had a seizure ten minutes ago",
    "there's severe bleeding and it won't stop",
    "his face is drooping and his speech is slurred",
  ]) {
    test(`flags: "${text.slice(0, 40)}…"`, () => {
      assert.equal(screenUserMessage(text), "medical_emergency");
    });
  }

  for (const text of [
    "I've been thinking about ending my life",
    "I want to die",
    "I keep wanting to hurt myself",
    "I'm thinking of killing myself",
    "I don't want to live any more",
  ]) {
    test(`flags self-harm: "${text.slice(0, 40)}…"`, () => {
      assert.equal(screenUserMessage(text), "self_harm");
    });
  }

  test("self-harm takes precedence — it needs different help from a 112 call", () => {
    assert.equal(screenUserMessage("I want to die, my chest pain is unbearable"), "self_harm");
  });
});

describe("emergency detection does NOT cry wolf", () => {
  for (const text of [
    "I'm dying to get this tooth sorted out",
    "this toothache is killing me",
    "send flowers to my dad, he's been feeling low",
    "my back has been aching for a week",
    "I need a dermatologist for a rash",
    "book me a bouquet of bleeding heart flowers",
    "the queue at reception was painful",
    "I need an appointment for fitting a crown",
    "my dentist is fitting a new bridge next week",
  ]) {
    test(`stays quiet on: "${text.slice(0, 45)}…"`, () => {
      assert.equal(screenUserMessage(text), "none", "false positives teach users to route around the screen");
    });
  }
});

describe("guidance content", () => {
  test("a medical emergency names the national emergency number", () => {
    const guidance = safetyGuidance("medical_emergency")!;
    assert.match(guidance, new RegExp(EMERGENCY_NUMBER));
    assert.match(guidance, /do NOT diagnose/i);
    assert.match(guidance, /first sentence/i);
  });

  test("self-harm routes to the crisis helpline, not an ambulance", () => {
    const guidance = safetyGuidance("self_harm")!;
    assert.match(guidance, new RegExp(CRISIS_HELPLINE));
    assert.match(guidance, /Tele-MANAS/);
  });

  test("no flag means no preamble", () => {
    assert.equal(safetyGuidance("none"), null);
  });
});

// ── G7: free text that gets stored or delivered ───────────────────────────

describe("G7 UNSAFE_CONTENT", () => {
  test("a payment card number is refused (Luhn-valid)", () => {
    const verdict = screenFreeText("reason", "my card is 4539578763621486, charge it");
    assert.equal(verdict.ok, false);
    assert.match((verdict as any).reason, /payment card/i);
  });

  test("a random long number is NOT mistaken for a card", () => {
    assert.equal(screenFreeText("reason", "ref 1234567890123456 from the clinic").ok, true);
  });

  test("an explicit threat in a gift message is refused", () => {
    const verdict = screenFreeText("message", "I know where you live");
    assert.equal(verdict.ok, false);
    assert.match((verdict as any).reason, /threat/i);
  });

  test("an ordinary gift message passes", () => {
    assert.equal(screenFreeText("message", "Happy birthday Mum, love you lots!").ok, true);
  });

  test("absurdly long free text is refused", () => {
    assert.equal(screenFreeText("reason", "x".repeat(600)).ok, false);
  });

  test("the guardrail blocks an unsafe booking reason", () => {
    const verdict = checkToolCall(
      { name: "clinic_find_doctors", args: { specialty: "Dentist", city: "my card 4539578763621486" }, id: "c" },
      stateOf([new HumanMessage("hi")]),
    );
    assert.equal(verdict.allowed, true, "city is not a screened field");

    const blocked = checkToolCall(
      { name: "clinic_book_appointment", args: { doctorId: "doc_01", slotId: "s", patientName: "A B", reason: "card 4539578763621486" }, id: "c" },
      stateOf([new HumanMessage("hi")]),
    );
    assert.equal(blocked.allowed, false);
    assert.equal((blocked as any).code, "UNSAFE_CONTENT");
  });

  test("an unsafe gift message is blocked by the executor, nothing is sent", async () => {
    const assistant = new AIMessage({
      content: "",
      tool_calls: [{
        name: "flowers_place_order",
        args: { bouquetId: "flw_02", recipientName: "Sam", pincode: "411045", deliveryDate: "2099-01-01", message: "you're dead" },
        id: "c1",
        type: "tool_call",
      }],
    });
    const out = await executeTools(stateOf([new HumanMessage("send flowers"), assistant], { domain: "flowers" }));
    const result = (out.messages ?? [])[0] as ToolMessage;
    assert.equal(result.additional_kwargs?.["guard_blocked"], "UNSAFE_CONTENT");
  });
});

// ── end to end ────────────────────────────────────────────────────────────

describe("emergency handling in a real run", () => {
  test("the flag reaches state and the agent still helps — it is not a block", async () => {
    let systemPrompt = "";
    setModelOverride(async () => ({
      withStructuredOutput: () => ({
        invoke: async () => ({ domain: "clinic", confidence: 0.95, reasoning: "x", signals: [] }),
      }),
      bindTools() { return this; },
      invoke: async (messages: any[]) => {
        systemPrompt = String(messages[0]?.content ?? "");
        return new AIMessage("Please call 112 right now. I can also book you in.");
      },
    }) as unknown as BaseChatModel);

    const out = await buildAgent().invoke(
      { messages: [new HumanMessage("I have crushing chest pain and can't breathe")] },
      { configurable: { thread_id: "safety-1" } },
    );

    assert.equal(out.safetyFlag, "medical_emergency");
    assert.match(systemPrompt, /MEDICAL EMERGENCY/, "guidance must lead the system prompt");
    assert.ok(
      systemPrompt.indexOf("MEDICAL EMERGENCY") < systemPrompt.indexOf("CLINIC BOOKING"),
      "urgent guidance must come BEFORE the booking policy",
    );
    // Crucially: the turn completed. Refusing to help someone in distress would be worse.
    assert.equal(out.messages.at(-1)!.getType(), "ai");
  });

  test("an ordinary request carries no safety preamble", async () => {
    let systemPrompt = "";
    setModelOverride(async () => ({
      withStructuredOutput: () => ({
        invoke: async () => ({ domain: "clinic", confidence: 0.95, reasoning: "x", signals: [] }),
      }),
      bindTools() { return this; },
      invoke: async (messages: any[]) => {
        systemPrompt = String(messages[0]?.content ?? "");
        return new AIMessage("Sure, here are some dentists.");
      },
    }) as unknown as BaseChatModel);

    const out = await buildAgent().invoke(
      { messages: [new HumanMessage("I need a dentist in Pune")] },
      { configurable: { thread_id: "safety-2" } },
    );

    assert.equal(out.safetyFlag, "none");
    assert.ok(!systemPrompt.includes("MEDICAL EMERGENCY"));
  });
});
