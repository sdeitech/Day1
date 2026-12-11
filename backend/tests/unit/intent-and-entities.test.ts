import { describe, expect, it } from "vitest";
import { extractDate, extractTime, MockLLMProvider } from "../../src/agents/mock-provider.js";
import type { InputItem } from "../../src/agents/llm-provider.js";
import { isExplicitConfirmation } from "../../src/tools/common.tools.js";
import { createToolRegistry } from "../../src/tools/registry.js";

const TODAY = "2027-01-04"; // a Monday
const instructions = (pending?: string) =>
  `...\n- Today is Mon, Jan 4, 2027 (${TODAY}), local time 08:00 (UTC).\n${pending ? `ACTIVE_PENDING_ACTION_ID: ${pending}` : ""}`;
const user = (content: string): InputItem => ({ role: "user", content });

async function firstStep(text: string, pending?: string) {
  const provider = new MockLLMProvider();
  const res = await provider.createResponse({ instructions: instructions(pending), input: [user(text)], tools: [] });
  const fc = res.output[0] as { type?: string; name?: string; arguments?: string };
  return fc.type === "function_call" ? { tool: fc.name, args: JSON.parse(fc.arguments ?? "{}") } : { text: res.outputText };
}

describe("entity extraction", () => {
  it.each([
    ["tomorrow", "2027-01-05"],
    ["the day after tomorrow", "2027-01-06"],
    ["today please", "2027-01-04"],
    ["on friday", "2027-01-08"],
    ["next monday", "2027-01-11"],
    ["2027-02-14", "2027-02-14"],
    ["Feb 3rd", "2027-02-03"],
    ["3 March", "2027-03-03"],
    ["Dec 25", "2027-12-25"],
    ["tomorrow, no actually friday", "2027-01-08"],
  ])("resolves date %j", (text, expected) => {
    expect(extractDate(text, TODAY)).toBe(expected);
  });

  it.each([
    ["10am", "10:00"],
    ["at 2:30 pm", "14:30"],
    ["12pm", "12:00"],
    ["14:45", "14:45"],
    ["call +1 555 010 2030 at 9:30", "09:30"],
  ])("resolves time %j", (text, expected) => {
    expect(extractTime(text)).toBe(expected);
  });

  it("does not mistake dates or phone numbers for times", () => {
    expect(extractTime("2027-01-05")).toBeNull();
    expect(extractTime("+1 555 010 2030")).toBeNull();
  });
});

describe("intent and business identification (mock AI)", () => {
  it("routes clinic requests to clinic tools", async () => {
    expect(await firstStep("I need to see a cardiologist")).toMatchObject({ tool: "list_doctors" });
    expect(await firstStep("What specializations does the clinic have?")).toMatchObject({ tool: "list_specializations" });
  });

  it("routes florist requests to florist tools", async () => {
    expect(await firstStep("I'd like to send some roses")).toMatchObject({ tool: "list_flowers" });
  });

  it("asks which business when the intent is unclear", async () => {
    const step = await firstStep("hello there");
    expect(step.text).toMatch(/CareWell Clinic and Bloom Florist/);
  });

  it("asks for missing tracking details", async () => {
    const step = await firstStep("Can you track my appointment?");
    expect(step.text).toMatch(/reference code/i);
    expect(await firstStep("track appointment CW-ABC234, phone 555 010 2030")).toMatchObject({
      tool: "track_appointment",
      args: { referenceCode: "CW-ABC234", phone: "555 010 2030" },
    });
  });

  it("confirms only on an explicit yes when a summary is pending", async () => {
    const id = "11111111-1111-4111-8111-111111111111";
    expect(await firstStep("yes please", id)).toMatchObject({ tool: "confirm_pending_action", args: { pendingActionId: id } });
    expect(await firstStep("no", id)).toMatchObject({ tool: "discard_pending_action" });
  });
});

describe("server-side confirmation guard", () => {
  it.each(["yes", "Yes, book it", "confirm", "ok go ahead", "yes, cancel it", "Sounds good!"])("accepts %j", (text) => {
    expect(isExplicitConfirmation(text)).toBe(true);
  });
  it.each(["no", "yes but change the time", "maybe", "what time is it?", "book Dr Hart tomorrow", "ok wait"])("rejects %j", (text) => {
    expect(isExplicitConfirmation(text)).toBe(false);
  });
});

describe("tool registry", () => {
  it("exposes only whitelisted business tools with object JSON schemas", () => {
    const registry = createToolRegistry();
    const tools = registry.toFunctionTools();
    expect(tools.length).toBe(16);
    for (const t of tools) {
      expect(t.type).toBe("function");
      expect(t.parameters.type).toBe("object");
      expect(t.description.length).toBeGreaterThan(20);
      expect(t.parameters).not.toHaveProperty("$schema");
    }
    expect(registry.names().some((n) => /sql|shell|exec|eval|http|fetch/i.test(n))).toBe(false);
  });
});
