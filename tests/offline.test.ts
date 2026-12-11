/**
 * Offline tests — no API key, no tokens spent.   npm test
 *
 * Covers everything except the model calls: capability scoping, every tool's
 * happy path and failure path, the guardrail logic, and graph construction.
 */

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { AIMessage, HumanMessage } from "@langchain/core/messages";
import { END } from "@langchain/langgraph";

import { buildAgent } from "../src/agent/graph.js";
import { AgentState, type AgentStateType } from "../src/agent/state.js";
import {
  CONFIDENCE_THRESHOLD,
  afterReasoner,
  effectiveDomain,
  hasPendingToolCalls,
} from "../src/agent/deterministic/policy.js";
import { ALL_TOOLS, toolsForDomain, type Domain } from "../src/agent/execution/registry.js";
import { MAX_TOOL_STEPS } from "../src/config.js";
import { BOOKING_SITES } from "../src/agent/execution/directory/data.js";
import { resolveSearchProvider, sanitize } from "../src/agent/execution/search/providers.js";
import { isCommitTool } from "../src/agent/deterministic/guardrails.js";
import { FOLLOW_UP_CASES, ROUTING_CASES } from "./cases.js";

// ── helpers ───────────────────────────────────────────────────────────────

const call = async (name: string, args: Record<string, unknown> = {}): Promise<any> => {
  const tool = ALL_TOOLS.find((t) => t.name === name);
  assert.ok(tool, `tool ${name} is registered`);
  return JSON.parse(String(await tool!.invoke(args)));
};

const tomorrow = (): string => {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return d.toISOString().slice(0, 10);
};

/** Minimal state object for exercising the pure policy functions. */
const stateWith = (partial: Partial<AgentStateType>): AgentStateType =>
  ({
    messages: [],
    domain: "unclear",
    confidence: 0,
    reasoning: "",
    signals: [],
    toolSteps: 0,
    safetyFlag: "none",
    ...partial,
  }) as AgentStateType;

const aiWithToolCall = () =>
  new AIMessage({
    content: "",
    tool_calls: [{ name: "clinic_find_doctors", args: {}, id: "call_1", type: "tool_call" }],
  });

// ── 1. capability scoping ─────────────────────────────────────────────────

describe("domain -> capability scoping", () => {
  const expected: Record<Domain, string[]> = {
    clinic: ["clinic_list_specialties", "clinic_find_doctors", "clinic_check_availability", "clinic_book_appointment", "directory_find_booking_sites", "web_search"],
    flowers: ["flowers_browse_catalog", "flowers_check_delivery", "flowers_place_order", "directory_find_booking_sites", "web_search"],
    both: [],
    smalltalk: [],
    unclear: [],
  };

  test("clinic gets exactly the clinic tools", () => {
    assert.deepEqual(toolsForDomain("clinic").map((t) => t.name), expected.clinic);
  });

  test("flowers gets exactly the flower tools", () => {
    assert.deepEqual(toolsForDomain("flowers").map((t) => t.name), expected.flowers);
  });

  test("a clinic booking cannot see any flower tool", () => {
    const names = toolsForDomain("clinic").map((t) => t.name);
    assert.ok(!names.some((n) => n.startsWith("flowers_")));
  });

  test("a flower order cannot see any clinic tool", () => {
    const names = toolsForDomain("flowers").map((t) => t.name);
    assert.ok(!names.some((n) => n.startsWith("clinic_")));
  });

  test("'both' gets the union, with the shared directory counted once", () => {
    const names = toolsForDomain("both").map((t) => t.name);
    assert.equal(names.length, 9);
    assert.equal(new Set(names).size, 9, "cross-cutting tools must not be duplicated");
  });

  test("smalltalk and unclear get no tools at all", () => {
    assert.equal(toolsForDomain("smalltalk").length, 0);
    assert.equal(toolsForDomain("unclear").length, 0);
  });

  test("tool names are unique", () => {
    assert.equal(new Set(ALL_TOOLS.map((t) => t.name)).size, ALL_TOOLS.length);
  });
});

// ── 2. clinic tools ───────────────────────────────────────────────────────

describe("clinic tools", () => {
  test("finds a dentist in Pune", async () => {
    const result = await call("clinic_find_doctors", { specialty: "Dentist", city: "Pune" });
    assert.ok(result.found > 0);
    assert.ok(result.doctors.every((d: any) => d.city === "Pune" && d.specialty === "Dentist"));
  });

  test("unknown specialty returns a hint instead of an empty void", async () => {
    const result = await call("clinic_find_doctors", { specialty: "Astrologer" });
    assert.equal(result.found, 0);
    assert.match(result.hint, /Available specialties/);
  });

  test("rejects an unknown doctor id", async () => {
    const result = await call("clinic_check_availability", { doctorId: "doc_99" });
    assert.match(result.error, /Unknown doctorId/);
  });

  test("books a slot, then refuses to double-book it", async () => {
    const doctors = await call("clinic_find_doctors", { specialty: "Cardiologist" });
    const doctorId = doctors.doctors[0].id;
    const slots = await call("clinic_check_availability", { doctorId });
    assert.ok(slots.openSlots.length > 0);
    const slotId = slots.openSlots[0].slotId;

    const booked = await call("clinic_book_appointment", { doctorId, slotId, patientName: "Satyam", reason: "chest pain" });
    assert.equal(booked.status, "CONFIRMED");
    assert.equal(booked.appointment.patientName, "Satyam");

    const again = await call("clinic_book_appointment", { doctorId, slotId, patientName: "Someone Else" });
    assert.match(again.error, /already taken/);
  });

  test("refuses a slot belonging to another doctor", async () => {
    const slots = await call("clinic_check_availability", { doctorId: "doc_01" });
    const result = await call("clinic_book_appointment", {
      doctorId: "doc_03", slotId: slots.openSlots[0].slotId, patientName: "X",
    });
    assert.match(result.error, /does not belong/);
  });
});

// ── 3. flower tools ───────────────────────────────────────────────────────

describe("flower tools", () => {
  test("browses by occasion", async () => {
    const result = await call("flowers_browse_catalog", { occasion: "birthday" });
    assert.ok(result.found > 0);
  });

  test("respects a price ceiling", async () => {
    const result = await call("flowers_browse_catalog", { maxPriceInr: 1000 });
    assert.ok(result.bouquets.every((b: any) => b.priceInr <= 1000));
  });

  test("confirms a serviceable pincode and its fee", async () => {
    const result = await call("flowers_check_delivery", { pincode: "411045", deliveryDate: tomorrow() });
    assert.equal(result.serviceable, true);
    assert.equal(typeof result.deliveryFeeInr, "number");
  });

  test("refuses an unserviceable pincode with a list of valid ones", async () => {
    const result = await call("flowers_check_delivery", { pincode: "999999", deliveryDate: tomorrow() });
    assert.equal(result.serviceable, false);
    assert.match(result.hint, /411001/);
  });

  test("flags same-day as unavailable where the zone does not support it", async () => {
    const todayStr = new Date().toISOString().slice(0, 10);
    const result = await call("flowers_check_delivery", { pincode: "400001", deliveryDate: todayStr });
    assert.equal(result.sameDayAvailable, false);
    assert.match(result.note, /next day/);
  });

  test("places an order and totals item + delivery", async () => {
    const result = await call("flowers_place_order", {
      bouquetId: "flw_02", recipientName: "Mum", pincode: "411045", deliveryDate: tomorrow(), message: "Happy birthday!",
    });
    assert.equal(result.status, "CONFIRMED");
    assert.equal(result.order.totalInr, result.order.itemInr + result.order.deliveryInr);
  });

  test("refuses an out-of-stock bouquet", async () => {
    const result = await call("flowers_place_order", {
      bouquetId: "flw_06", recipientName: "X", pincode: "411045", deliveryDate: tomorrow(),
    });
    assert.match(result.error, /out of stock/);
  });

  test("refuses an order to an unserviceable pincode", async () => {
    const result = await call("flowers_place_order", {
      bouquetId: "flw_02", recipientName: "X", pincode: "999999", deliveryDate: tomorrow(),
    });
    assert.match(result.error, /not serviceable/);
  });
});

// ── 3b. external referral directory ───────────────────────────────────────

describe("external booking directory", () => {
  test("returns only clinic sites for the clinic domain", async () => {
    const result = await call("directory_find_booking_sites", { domain: "clinic" });
    assert.ok(result.found > 0);
    assert.ok(result.sites.every((s: any) => s.domain === "clinic"));
  });

  test("returns only flower sites for the flowers domain", async () => {
    const result = await call("directory_find_booking_sites", { domain: "flowers" });
    assert.ok(result.found > 0);
    assert.ok(result.sites.every((s: any) => s.domain === "flowers"));
  });

  test("every site has a well-formed https URL and a name", () => {
    for (const site of BOOKING_SITES) {
      assert.match(site.url, /^https:\/\/[a-z0-9.-]+\.[a-z]{2,}$/, `bad url: ${site.url}`);
      assert.ok(site.name.trim().length > 1, `bad name: ${site.name}`);
      assert.ok(site.covers.trim().length > 0, `${site.name} has no coverage note`);
    }
  });

  test("results carry the not-our-network disclaimer", async () => {
    const result = await call("directory_find_booking_sites", { domain: "flowers" });
    assert.match(result.disclaimer, /third-party/i);
    assert.match(result.disclaimer, /cannot book/i);
  });

  test("the referral reason is passed through for the model to quote", async () => {
    const result = await call("directory_find_booking_sites", {
      domain: "flowers",
      reason: "we do not deliver to 560001",
    });
    assert.equal(result.reason, "we do not deliver to 560001");
  });

  test("it is read-only — never a commit tool", () => {
    assert.ok(!isCommitTool("directory_find_booking_sites"));
  });
});

// ── 3c. web search ────────────────────────────────────────────────────────

describe("web search", () => {
  test("sanitize strips control characters and caps length", () => {
    assert.equal(sanitize("a\u0000b\u001Fc   d"), "a b c d");
    assert.equal(sanitize("x".repeat(900), 400).length, 400);
    assert.equal(sanitize(undefined), "");
  });

  test("with no provider configured it degrades to the curated directory", async () => {
    const previous = { p: process.env.SEARCH_PROVIDER, k: process.env.TAVILY_API_KEY };
    process.env.SEARCH_PROVIDER = "none";
    delete process.env.TAVILY_API_KEY;
    try {
      const result = await call("web_search", { query: "dentist in Nagpur" });
      assert.equal(result.searchAvailable, false);
      assert.equal(result.fallback, "curated_directory");
      assert.ok(result.sites.length > 0, "must still hand the user somewhere to go");
      assert.match(result.reason, /TAVILY_API_KEY|not configured/i);
    } finally {
      if (previous.p === undefined) delete process.env.SEARCH_PROVIDER; else process.env.SEARCH_PROVIDER = previous.p;
      if (previous.k !== undefined) process.env.TAVILY_API_KEY = previous.k;
    }
  });

  test("provider resolution follows the documented precedence", () => {
    const previous = { p: process.env.SEARCH_PROVIDER, k: process.env.TAVILY_API_KEY };
    try {
      delete process.env.SEARCH_PROVIDER;
      delete process.env.TAVILY_API_KEY;
      assert.equal(resolveSearchProvider(), "none");

      process.env.TAVILY_API_KEY = "tvly-test";
      assert.equal(resolveSearchProvider(), "tavily", "a key present should enable search");

      process.env.SEARCH_PROVIDER = "duckduckgo";
      assert.equal(resolveSearchProvider(), "duckduckgo", "explicit choice must win over the key");
    } finally {
      if (previous.p === undefined) delete process.env.SEARCH_PROVIDER; else process.env.SEARCH_PROVIDER = previous.p;
      if (previous.k === undefined) delete process.env.TAVILY_API_KEY; else process.env.TAVILY_API_KEY = previous.k;
    }
  });

  test("web_search is read-only — never a commit tool", () => {
    assert.ok(!isCommitTool("web_search"));
  });
});

// ── 4. guardrails (layer 3) ───────────────────────────────────────────────

describe("policy guardrails", () => {
  test("a confident routing decision is acted on", () => {
    assert.equal(effectiveDomain(stateWith({ domain: "flowers", confidence: 0.95 })), "flowers");
  });

  test("a low-confidence decision is downgraded to 'unclear' (agent asks, not acts)", () => {
    assert.equal(effectiveDomain(stateWith({ domain: "flowers", confidence: 0.3 })), "unclear");
    assert.equal(toolsForDomain(effectiveDomain(stateWith({ domain: "clinic", confidence: 0.1 }))).length, 0);
  });

  test("the threshold boundary is inclusive", () => {
    assert.equal(effectiveDomain(stateWith({ domain: "clinic", confidence: CONFIDENCE_THRESHOLD })), "clinic");
  });

  test("smalltalk is never upgraded by confidence", () => {
    assert.equal(effectiveDomain(stateWith({ domain: "smalltalk", confidence: 1 })), "smalltalk");
  });

  test("no pending tool calls -> the turn ends", () => {
    const state = stateWith({ messages: [new HumanMessage("hi"), new AIMessage("hello!")] });
    assert.equal(hasPendingToolCalls(state), false);
    assert.equal(afterReasoner(state), END);
  });

  test("pending tool calls within budget -> run the tools", () => {
    const state = stateWith({ messages: [aiWithToolCall()], toolSteps: 1 });
    assert.equal(hasPendingToolCalls(state), true);
    assert.equal(afterReasoner(state), "tools");
  });

  test("pending tool calls over budget -> finalize, never a bare END", () => {
    const state = stateWith({ messages: [aiWithToolCall()], toolSteps: MAX_TOOL_STEPS });
    assert.equal(afterReasoner(state), "finalize");
    assert.notEqual(afterReasoner(state), END); // an unanswered tool call would break the next turn
  });
});

// ── 5. graph + state ──────────────────────────────────────────────────────

describe("graph", () => {
  test("compiles with all four nodes", () => {
    const nodes = Object.keys(buildAgent().getGraph().nodes);
    for (const name of ["route", "reason", "tools", "finalize"]) {
      assert.ok(nodes.includes(name), `missing node: ${name}`);
    }
  });

  test("state defaults are safe (no domain assumed, no budget burned)", () => {
    const { domain, confidence, toolSteps, signals } = AgentState.fields;
    assert.equal(domain.parse(undefined), "unclear");
    assert.equal(confidence.parse(undefined), 0);
    assert.equal(toolSteps.parse(undefined), 0);
    assert.deepEqual(signals.parse(undefined), []);
  });
});

// ── 6. the test dataset itself ────────────────────────────────────────────

describe("routing dataset", () => {
  test("case ids are unique", () => {
    const ids = [...ROUTING_CASES, ...FOLLOW_UP_CASES].map((c) => c.id);
    assert.equal(new Set(ids).size, ids.length);
  });

  test("every case expects at least one domain", () => {
    for (const c of ROUTING_CASES) assert.ok(c.expect.length > 0, c.id);
  });

  test("covers all five domains and includes tricky cases", () => {
    const covered = new Set(ROUTING_CASES.flatMap((c) => c.expect));
    for (const d of ["clinic", "flowers", "both", "smalltalk", "unclear"] as Domain[]) {
      assert.ok(covered.has(d), `no case covers ${d}`);
    }
    assert.ok(ROUTING_CASES.filter((c) => c.tricky).length >= 3);
  });
});
