/**
 * End-to-end graph tests with a SCRIPTED model.   npm test
 *
 * These run the real graph — route -> reason -> guardrails -> tools -> reason —
 * with a stub standing in for the LLM, so the whole agent loop is exercised
 * without an API key or a single token spent.
 *
 * The stub also RECORDS which tools it was handed, which is how we prove the
 * central claim of the project inside a real run: a clinic booking is never
 * even shown the flower tools.
 */

import { test, describe, afterEach } from "node:test";
import assert from "node:assert/strict";
import { AIMessage, HumanMessage, type BaseMessage } from "@langchain/core/messages";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";

import { buildAgent } from "../src/agent/graph.js";
import { setModelOverride } from "../src/agent/intelligence/model.js";
import type { Domain } from "../src/agent/execution/registry.js";
import { countAppointments } from "../src/agent/execution/clinic/data.js";

type Step = { content: string; toolCalls?: { name: string; args: Record<string, unknown> }[] };

/** Records what it was asked, replays a fixed script. */
class ScriptedModel {
  public toolsSeen: string[][] = [];
  private index = 0;

  constructor(
    private readonly route: { domain: Domain; confidence: number },
    private readonly steps: Step[],
  ) {}

  withStructuredOutput() {
    return {
      invoke: async () => ({
        domain: this.route.domain,
        confidence: this.route.confidence,
        reasoning: "scripted",
        signals: ["scripted"],
      }),
    };
  }

  bindTools(tools: { name: string }[]) {
    this.toolsSeen.push(tools.map((t) => t.name));
    return this;
  }

  async invoke(_messages: BaseMessage[]): Promise<AIMessage> {
    const step = this.steps[this.index] ?? { content: "done" };
    this.index += 1;
    return new AIMessage({
      content: step.content,
      tool_calls: (step.toolCalls ?? []).map((c, i) => ({
        name: c.name,
        args: c.args,
        id: `call_${this.index}_${i}`,
        type: "tool_call" as const,
      })),
    });
  }
}

function install(route: { domain: Domain; confidence: number }, steps: Step[]): ScriptedModel {
  const model = new ScriptedModel(route, steps);
  setModelOverride(async () => model as unknown as BaseChatModel);
  return model;
}

const run = (text: string, thread = `t_${Math.random()}`) =>
  buildAgent().invoke({ messages: [new HumanMessage(text)] }, { configurable: { thread_id: thread } });

afterEach(() => setModelOverride(null));

describe("graph end to end (scripted model)", () => {
  test("a clinic request is handed ONLY clinic + shared tools", async () => {
    const model = install({ domain: "clinic", confidence: 0.95 }, [{ content: "Here are the dentists." }]);
    await run("I need a dentist in Pune");

    const armed = model.toolsSeen[0] ?? [];
    assert.ok(armed.includes("clinic_find_doctors"), "clinic tools must be present");
    assert.ok(!armed.some((n) => n.startsWith("flowers_")), "flower tools must NOT be reachable");
  });

  test("a flower request is handed ONLY flower + shared tools", async () => {
    const model = install({ domain: "flowers", confidence: 0.95 }, [{ content: "Here are the bouquets." }]);
    await run("send roses to my wife");

    const armed = model.toolsSeen[0] ?? [];
    assert.ok(armed.includes("flowers_browse_catalog"));
    assert.ok(!armed.some((n) => n.startsWith("clinic_")), "clinic tools must NOT be reachable");
  });

  test("a low-confidence route arms no tools at all", async () => {
    const model = install({ domain: "clinic", confidence: 0.2 }, [{ content: "Could you tell me more?" }]);
    const out = await run("book me something");

    assert.equal(model.toolsSeen.length, 0, "bindTools must not be called when nothing is armed");
    assert.equal(out.domain, "clinic");
    assert.ok(out.confidence < 0.6);
  });

  test("a full tool loop runs: reason -> tools -> reason", async () => {
    install({ domain: "clinic", confidence: 0.95 }, [
      { content: "", toolCalls: [{ name: "clinic_find_doctors", args: { specialty: "Dentist", city: "Pune" } }] },
      { content: "Dr. Ananya Rao is free tomorrow at 09:30." },
    ]);
    const out = await run("I need a dentist in Pune");

    const kinds = out.messages.map((m) => m.getType());
    assert.deepEqual(kinds, ["human", "ai", "tool", "ai"], "one full loop through the tool node");
    assert.match(out.messages.at(-1)!.text, /Ananya Rao/);
    assert.ok(out.toolSteps >= 2);
  });

  test("a guardrail blocks a cross-domain call inside a real run", async () => {
    install({ domain: "clinic", confidence: 0.95 }, [
      // The model misbehaves and reaches for a flower tool.
      { content: "", toolCalls: [{ name: "flowers_place_order", args: { bouquetId: "flw_02" } }] },
      { content: "Sorry — I can only help with clinic bookings here." },
    ]);
    const out = await run("book me a dentist");

    const toolMessage = out.messages.find((m) => m.getType() === "tool")!;
    assert.equal(toolMessage.additional_kwargs?.["guard_blocked"], "OUT_OF_DOMAIN");
    // and the agent recovered rather than crashing
    assert.equal(out.messages.at(-1)!.getType(), "ai");
  });

  test("an unconfirmed booking is refused end to end — nothing is written", async () => {
    install({ domain: "clinic", confidence: 0.95 }, [
      { content: "", toolCalls: [{ name: "clinic_check_availability", args: { doctorId: "doc_01" } }] },
      // Same turn: tries to commit without the user confirming.
      {
        content: "",
        toolCalls: [{
          name: "clinic_book_appointment",
          args: { doctorId: "doc_01", slotId: "slot_doc_01_1_0", patientName: "Satyam" },
        }],
      },
      { content: "Shall I book the 09:30 slot?" },
    ]);
    const before = countAppointments();
    const out = await run("book me a dentist");

    const blocked = out.messages.filter((m) => m.additional_kwargs?.["guard_blocked"]);
    assert.equal(blocked.length, 1);
    assert.equal(blocked[0]!.additional_kwargs?.["guard_blocked"], "UNCONFIRMED_COMMIT");
    // Check the database, not the text: "UNCONFIRMED_COMMIT" contains the
    // substring "CONFIRMED", so a string match here would be meaningless.
    assert.equal(countAppointments(), before, "no appointment may be written without confirmation");
  });

  test("the step budget ends the turn through finalize, never on an open tool call", async () => {
    // Always asks for another tool — would loop forever without the budget.
    const greedy: Step[] = Array.from({ length: 30 }, () => ({
      content: "",
      toolCalls: [{ name: "clinic_find_doctors", args: {} }],
    }));
    install({ domain: "clinic", confidence: 0.95 }, greedy);
    const out = await run("find me every dentist");

    const last = out.messages.at(-1)!;
    assert.equal(last.getType(), "ai", "a turn must never end on an unanswered tool call");
    assert.ok(out.toolSteps >= 8, "the budget should have been spent");
    // every tool_use got a result
    const toolUses = out.messages.filter((m) => m.getType() === "ai" && (m as AIMessage).tool_calls?.length)
      .reduce((n, m) => n + ((m as AIMessage).tool_calls?.length ?? 0), 0);
    const toolResults = out.messages.filter((m) => m.getType() === "tool").length;
    assert.equal(toolUses, toolResults, "every tool call must have exactly one result");
  });

  test("smalltalk gets no tools and still answers", async () => {
    const model = install({ domain: "smalltalk", confidence: 0.99 }, [
      { content: "I can book clinic appointments and send flowers." },
    ]);
    const out = await run("hi, what can you do?");

    assert.equal(model.toolsSeen.length, 0);
    assert.match(out.messages.at(-1)!.text, /clinic|flowers/i);
  });
});
