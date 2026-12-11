import OpenAI from "openai";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { BookingAgent } from "../../src/agents/booking-agent.js";
import { OpenAIResponsesProvider } from "../../src/agents/llm-provider.js";
import { createApp } from "../../src/app.js";
import { createPrismaClient } from "../../src/config/database.js";
import { createServices } from "../../src/services/index.js";
import type { Services } from "../../src/services/index.js";
import { createToolRegistry } from "../../src/tools/registry.js";
import { doctorByName, MONDAY, resetDatabase } from "../helpers/db.js";
import { call, ScriptedProvider, textStep, toolStep } from "../helpers/fakes.js";

let services: Services;
let hartId: string;

beforeEach(async () => {
  services = createServices(await resetDatabase());
  hartId = (await doctorByName("Hart")).id;
});

const agentWith = (provider: ScriptedProvider, maxSteps = 8) =>
  new BookingAgent(services, provider, createToolRegistry(), { maxSteps, historyLimit: 40 });

const bookingArgs = () => ({
  doctorId: hartId,
  startsAt: `${MONDAY}T10:00`,
  patient: { fullName: "Jane Doe", phone: "+15550102030" },
});

describe("agent tool-calling loop", () => {
  it("sends tool definitions, executes the chosen tool and feeds the result back", async () => {
    const provider = new ScriptedProvider([toolStep(call("list_doctors", { specialization: "cardio" })), textStep("Dr. Rohan Mehta is our cardiologist.")]);
    const reply = await agentWith(provider).handleMessage(undefined, "Which cardiologists do you have?");

    expect(reply.message.content).toBe("Dr. Rohan Mehta is our cardiologist.");
    expect(reply.toolCalls).toEqual([{ name: "list_doctors", ok: true }]);
    const toolNames = provider.requests[0]?.tools.map((t) => t.name) ?? [];
    expect(toolNames).toEqual(expect.arrayContaining(["list_doctors", "check_doctor_availability", "prepare_florist_order", "confirm_pending_action"]));
    expect(toolNames.some((n) => /sql|shell|exec|query/i.test(n))).toBe(false);
    const [output] = provider.lastToolOutputs();
    expect(output?.ok).toBe(true);
    expect(output?.data.doctors[0].fullName).toBe("Dr. Rohan Mehta");
  });

  it("executes several tool calls from one model step", async () => {
    const provider = new ScriptedProvider([
      toolStep(call("list_doctors"), call("list_flowers", { search: "rose" })),
      textStep("Here you go."),
    ]);
    const reply = await agentWith(provider).handleMessage(undefined, "Show me doctors and roses");
    expect(reply.toolCalls.map((t) => t.name)).toEqual(["list_doctors", "list_flowers"]);
    expect(provider.lastToolOutputs()).toHaveLength(2);
  });

  it("returns structured errors for invalid arguments and unknown tools instead of crashing", async () => {
    const provider = new ScriptedProvider([
      toolStep(call("check_doctor_availability", { doctorId: "nope", date: "tomorrow" }), call("drop_all_tables")),
      textStep("Could you tell me which date?"),
    ]);
    const reply = await agentWith(provider).handleMessage(undefined, "Is Dr Hart free?");
    const [invalid, unknown] = provider.lastToolOutputs();
    expect(invalid).toMatchObject({ ok: false, error: { code: "VALIDATION_ERROR" } });
    expect(unknown).toMatchObject({ ok: false, error: { code: "UNKNOWN_TOOL" } });
    expect(reply.toolCalls.every((t) => !t.ok)).toBe(true);
  });

  it("stops after the maximum number of tool steps", async () => {
    const provider = new ScriptedProvider(Array.from({ length: 3 }, () => toolStep(call("list_doctors"))));
    const reply = await agentWith(provider, 3).handleMessage(undefined, "loop forever");
    expect(provider.requests).toHaveLength(3);
    expect(reply.message.content).toMatch(/couldn't complete/i);
  });

  it("keeps conversation context across turns, including earlier tool results", async () => {
    const provider = new ScriptedProvider([toolStep(call("list_doctors")), textStep("We have 5 doctors."), textStep("Sure.")]);
    const agent = agentWith(provider);
    const first = await agent.handleMessage(undefined, "List doctors");
    await agent.handleMessage(first.conversationId, "Book the first one");
    const input = provider.requests[2]?.input ?? [];
    const types = input.map((i) => ("type" in i && i.type) || ("role" in i && i.role));
    expect(types).toEqual(["user", "function_call", "function_call_output", "assistant", "user"]);
  });
});

describe("confirmation is enforced by the server", () => {
  it("prepares a summary without booking anything", async () => {
    const provider = new ScriptedProvider([toolStep(call("prepare_appointment_booking", bookingArgs())), textStep("Please confirm.")]);
    const reply = await agentWith(provider).handleMessage(undefined, "Book Dr Hart Monday 10am, Jane Doe +15550102030");
    expect(reply.pendingAction?.status).toBe("PENDING");
    expect(reply.pendingAction?.summary.lines.find((l) => l.label === "Doctor")?.value).toContain("Hart");
    expect(reply.message.metadata?.pendingAction).toBeTruthy();
    expect(await services.db.appointment.count()).toBe(0);
  });

  it("rejects confirming in the same turn the summary was prepared", async () => {
    const provider = new ScriptedProvider([
      toolStep(call("prepare_appointment_booking", bookingArgs())),
      (req) => {
        const id = /ACTIVE_PENDING_ACTION_ID: (\S+)/.exec(req.instructions)?.[1];
        return toolStep(call("confirm_pending_action", { pendingActionId: id }));
      },
      textStep("I need your confirmation first."),
    ]);
    const reply = await agentWith(provider).handleMessage(undefined, "yes book Dr Hart Monday 10am for Jane Doe +15550102030");
    expect(provider.lastToolOutputs().at(-1)).toMatchObject({ ok: false, error: { code: "CONFIRMATION_REQUIRED" } });
    expect(reply.confirmation).toBeNull();
    expect(await services.db.appointment.count()).toBe(0);
  });

  it("rejects confirmation when the user's message is not an explicit yes", async () => {
    const provider = new ScriptedProvider([
      toolStep(call("prepare_appointment_booking", bookingArgs())),
      textStep("Shall I book it?"),
      (req) => toolStep(call("confirm_pending_action", { pendingActionId: /ACTIVE_PENDING_ACTION_ID: (\S+)/.exec(req.instructions)?.[1] })),
      textStep("Please reply yes to confirm."),
    ]);
    const agent = agentWith(provider);
    const first = await agent.handleMessage(undefined, "Book it");
    await agent.handleMessage(first.conversationId, "hmm, what about a different time?");
    expect(provider.lastToolOutputs().at(-1)).toMatchObject({ ok: false, error: { code: "CONFIRMATION_REQUIRED" } });
    expect(await services.db.appointment.count()).toBe(0);
  });

  it("books after an explicit yes and returns the real reference from the database", async () => {
    const provider = new ScriptedProvider([
      toolStep(call("prepare_appointment_booking", bookingArgs())),
      textStep("Shall I book it?"),
      (req) => toolStep(call("confirm_pending_action", { pendingActionId: /ACTIVE_PENDING_ACTION_ID: (\S+)/.exec(req.instructions)?.[1] })),
      (req) => {
        const outputs = req.input.filter((i) => "type" in i && i.type === "function_call_output");
        const result = JSON.parse((outputs.at(-1) as { output: string }).output);
        return textStep(`Booked! Reference ${result.data.confirmation.reference}.`);
      },
    ]);
    const agent = agentWith(provider);
    const first = await agent.handleMessage(undefined, "Book Dr Hart");
    const second = await agent.handleMessage(first.conversationId, "Yes, please book it");

    const appointment = await services.db.appointment.findFirstOrThrow();
    expect(second.confirmation?.reference).toBe(appointment.referenceCode);
    expect(second.message.content).toContain(appointment.referenceCode);
    expect(second.pendingAction).toBeNull();
  });

  it("replaces replies that contain invented reference numbers", async () => {
    const provider = new ScriptedProvider([textStep("All done! Your booking reference is CW-ZZZZZZ.")]);
    const reply = await agentWith(provider).handleMessage(undefined, "book me in");
    expect(reply.message.content).not.toContain("CW-ZZZZZZ");
    expect(reply.message.content).toMatch(/couldn't verify/i);
  });

  it("surfaces unavailable slots to the model as a structured error with alternatives", async () => {
    await services.clinic.bookAppointment({ ...bookingArgs(), patient: { fullName: "Someone Else", phone: "+15559990000" } });
    const provider = new ScriptedProvider([toolStep(call("prepare_appointment_booking", bookingArgs())), textStep("That slot is taken.")]);
    await agentWith(provider).handleMessage(undefined, "Book Dr Hart Monday 10am");
    const [result] = provider.lastToolOutputs();
    expect(result).toMatchObject({ ok: false, error: { code: "SLOT_UNAVAILABLE" } });
    expect((result?.error as { details?: { alternatives?: unknown[] } }).details?.alternatives?.length).toBeGreaterThan(0);
  });
});

describe("confirmation via the UI buttons (REST)", () => {
  it("confirms once, is idempotent on double click, and posts a confirmation message", async () => {
    const provider = new ScriptedProvider([toolStep(call("prepare_appointment_booking", bookingArgs())), textStep("Please confirm.")]);
    const app = createApp({ services, agent: agentWith(provider) });
    const chat = await request(app).post("/api/chat/messages").send({ message: "Book Dr Hart Monday 10am, Jane Doe +15550102030" });
    expect(chat.status).toBe(200);
    const { conversationId, pendingAction } = chat.body;

    const url = `/api/chat/conversations/${conversationId}/actions/${pendingAction.id}/confirm`;
    const [a, b] = await Promise.all([request(app).post(url), request(app).post(url)]);
    const statuses = [a.status, b.status].sort();
    expect(statuses[0]).toBe(200);
    expect(await services.db.appointment.count()).toBe(1);

    const again = await request(app).post(url);
    expect(again.status).toBe(200);
    expect(again.body.alreadyConfirmed).toBe(true);

    const transcript = await request(app).get(`/api/chat/conversations/${conversationId}`);
    expect(transcript.body.messages.at(-1).metadata.confirmation.reference).toMatch(/^DEMO-CW-/);
  });

  it("discards a summary on Cancel and cannot confirm it afterwards", async () => {
    const provider = new ScriptedProvider([toolStep(call("prepare_appointment_booking", bookingArgs())), textStep("Please confirm.")]);
    const app = createApp({ services, agent: agentWith(provider) });
    const chat = await request(app).post("/api/chat/messages").send({ message: "Book" });
    const base = `/api/chat/conversations/${chat.body.conversationId}/actions/${chat.body.pendingAction.id}`;
    expect((await request(app).post(`${base}/discard`)).status).toBe(200);
    const confirm = await request(app).post(`${base}/confirm`);
    expect(confirm.status).toBe(409);
    expect(await services.db.appointment.count()).toBe(0);
  });

  it("refuses expired summaries", async () => {
    const provider = new ScriptedProvider([toolStep(call("prepare_appointment_booking", bookingArgs())), textStep("Please confirm.")]);
    const app = createApp({ services, agent: agentWith(provider) });
    const chat = await request(app).post("/api/chat/messages").send({ message: "Book" });
    await services.db.pendingAction.update({ where: { id: chat.body.pendingAction.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const confirm = await request(app).post(`/api/chat/conversations/${chat.body.conversationId}/actions/${chat.body.pendingAction.id}/confirm`);
    expect(confirm.status).toBe(410);
    expect(confirm.body.error.code).toBe("ACTION_EXPIRED");
  });
});

describe("failure handling", () => {
  it("maps OpenAI API errors to AI_PROVIDER_ERROR and keeps the user's message", async () => {
    const failingClient = {
      responses: {
        create: async () => {
          throw new OpenAI.InternalServerError(500, { message: "upstream exploded" }, "upstream exploded", new Headers());
        },
      },
    } as unknown as OpenAI;
    const agent = new BookingAgent(services, new OpenAIResponsesProvider(failingClient, "gpt-test"), createToolRegistry());
    const app = createApp({ services, agent });
    const res = await request(app).post("/api/chat/messages").send({ message: "Hello" });
    expect(res.status).toBe(502);
    expect(res.body.error.code).toBe("AI_PROVIDER_ERROR");
    expect(JSON.stringify(res.body)).not.toContain("upstream exploded");
    expect(await services.db.conversationMessage.count({ where: { role: "USER" } })).toBe(1);
  });

  it("calls the OpenAI Responses API with instructions, input and function tools", async () => {
    let captured: Record<string, unknown> | undefined;
    const client = {
      responses: {
        create: async (params: Record<string, unknown>) => {
          captured = params;
          return { output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: "Hi!" }] }], output_text: "Hi!" };
        },
      },
    } as unknown as OpenAI;
    const agent = new BookingAgent(services, new OpenAIResponsesProvider(client, "gpt-test"), createToolRegistry());
    const reply = await agent.handleMessage(undefined, "Hello");
    expect(reply.message.content).toBe("Hi!");
    expect(captured?.model).toBe("gpt-test");
    expect(String(captured?.instructions)).toContain("CareWell Clinic");
    const tools = captured?.tools as Array<{ type: string; name: string; parameters: { type: string } }>;
    expect(tools.every((t) => t.type === "function" && t.parameters.type === "object")).toBe(true);
  });

  it("reports DATABASE_ERROR when PostgreSQL is unreachable", async () => {
    const brokenDb = createPrismaClient("postgresql://nobody:nothing@127.0.0.1:1/none");
    const brokenServices = createServices(brokenDb);
    const app = createApp({ services: brokenServices, agent: agentWith(new ScriptedProvider([])) });
    const health = await request(app).get("/api/health");
    expect(health.status).toBe(503);
    expect(health.body.database).toBe("down");
    const doctors = await request(app).get("/api/clinic/doctors");
    expect(doctors.status).toBe(503);
    expect(doctors.body.error.code).toBe("DATABASE_ERROR");
    await brokenDb.$disconnect();
  });

  it("turns tool-level database failures into a safe INTERNAL_ERROR for the model", async () => {
    const provider = new ScriptedProvider([toolStep(call("list_flowers")), textStep("Sorry, please try again later.")]);
    const agent = agentWith(provider);
    const original = services.florist.listFlowers.bind(services.florist);
    services.florist.listFlowers = async () => {
      throw new Error("connection terminated unexpectedly");
    };
    try {
      await agent.handleMessage(undefined, "show flowers");
    } finally {
      services.florist.listFlowers = original;
    }
    expect(provider.lastToolOutputs()[0]).toMatchObject({ ok: false, error: { code: "INTERNAL_ERROR" } });
    expect(JSON.stringify(provider.lastToolOutputs())).not.toContain("connection terminated");
  });
});
