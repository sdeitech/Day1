import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { createBookingAgent } from "../../src/agents/index.js";
import { MockLLMProvider } from "../../src/agents/mock-provider.js";
import { createApp } from "../../src/app.js";
import { createServices } from "../../src/services/index.js";
import type { Services } from "../../src/services/index.js";
import { resetDatabase } from "../helpers/db.js";

let services: Services;
let app: ReturnType<typeof createApp>;

beforeEach(async () => {
  services = createServices(await resetDatabase());
  app = createApp({ services, agent: createBookingAgent(services, new MockLLMProvider()) });
});

/** Drives a conversation through the public chat API, like the frontend does. */
function conversation() {
  let conversationId: string | undefined;
  return async (message: string) => {
    const res = await request(app).post("/api/chat/messages").send({ message, ...(conversationId ? { conversationId } : {}) });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    conversationId = res.body.conversationId;
    return res.body as {
      conversationId: string;
      message: { content: string };
      pendingAction: { id: string; summary: { totals?: Array<{ value: string }> } } | null;
      confirmation: { reference: string } | null;
      toolCalls: Array<{ name: string }>;
    };
  };
}

describe("end-to-end clinic conversation (mock AI)", () => {
  it("collects missing details, shows a summary, and books only after 'yes'", async () => {
    const say = conversation();

    const r1 = await say("I'd like to book an appointment with a cardiologist");
    expect(r1.toolCalls.map((t) => t.name)).toEqual(["list_doctors"]);
    expect(r1.message.content).toMatch(/Mehta/);
    expect(r1.message.content).toMatch(/which date/i);

    const r2 = await say("Monday 2027-01-04 please");
    expect(r2.toolCalls.map((t) => t.name)).toContain("check_doctor_availability");
    expect(r2.message.content).toMatch(/10:00/);

    const r3 = await say("10:30am");
    expect(r3.message.content).toMatch(/full name/i);
    expect(r3.pendingAction).toBeNull();

    const r4 = await say("My name is Jane Doe, phone +1 555 010 2030");
    expect(r4.toolCalls.map((t) => t.name)).toEqual(["prepare_appointment_booking"]);
    expect(r4.pendingAction).not.toBeNull();
    expect(r4.message.content).toMatch(/Reply "yes" to confirm/);
    expect(await services.db.appointment.count()).toBe(0);

    const r5 = await say("yes");
    expect(r5.toolCalls.map((t) => t.name)).toEqual(["confirm_pending_action"]);
    const appt = await services.db.appointment.findFirstOrThrow({ include: { doctor: true } });
    expect(appt.doctor.fullName).toBe("Dr. Rohan Mehta");
    expect(appt.startsAt.toISOString()).toBe("2027-01-04T10:30:00.000Z");
    expect(r5.confirmation?.reference).toBe(appt.referenceCode);
    expect(r5.message.content).toContain(appt.referenceCode);
    expect(r5.message.content).toMatch(/DEMO/);
  });

  it("explains when a requested time is not available", async () => {
    const say = conversation();
    await say("Book Dr Hart on 2027-01-04");
    const reply = await say("at 12:30pm");
    expect(reply.message.content).toMatch(/isn't available/);
  });

  it("does not book when the user declines", async () => {
    const say = conversation();
    await say("Appointment with Dr Hart on 2027-01-05 at 9am. My name is Ann Lee, phone 555 123 4567");
    const decline = await say("no");
    expect(decline.toolCalls.map((t) => t.name)).toEqual(["discard_pending_action"]);
    expect(await services.db.appointment.count()).toBe(0);
  });

  it("tracks and cancels an existing appointment with confirmation", async () => {
    const { appointment } = await services.clinic.bookAppointment({
      doctorId: (await services.clinic.listDoctors({ search: "Hart" }))[0]!.id,
      startsAt: "2027-01-05T09:00",
      patient: { fullName: "Ann Lee", phone: "5551234567" },
    });
    const say = conversation();
    const track = await say(`What's the status of my appointment ${appointment.referenceCode}? Phone 555 123 4567`);
    expect(track.message.content).toContain("Dr. Amelia Hart");

    const say2 = conversation();
    const prep = await say2(`Please cancel appointment ${appointment.referenceCode}, phone 555 123 4567`);
    expect(prep.pendingAction).not.toBeNull();
    const done = await say2("yes, cancel it");
    expect(done.confirmation).not.toBeNull();
    expect((await services.db.appointment.findFirstOrThrow()).status).toBe("CANCELLED");
  });
});

describe("end-to-end florist conversation (mock AI)", () => {
  it("builds an order step by step with backend totals and places it after confirmation", async () => {
    const say = conversation();
    const r1 = await say("What flowers do you have?");
    expect(r1.message.content).toMatch(/Red Rose/);

    const r2 = await say("I'd like 12 red roses and 3 white lilies");
    expect(r2.toolCalls.map((t) => t.name)).toEqual(["calculate_order_quote"]);
    expect(r2.message.content).toMatch(/total: \$81\.99/); // 12 x 4.50 + 3 x 6.00 = 72.00, + 9.99 delivery
    expect(r2.message.content).toMatch(/still need/);

    const r3 = await say(
      "My name is Alex Kim, phone 555 222 3333. Recipient is Sam Kim, address: 12 Garden Lane, Springfield, 62704. Deliver tomorrow afternoon. Card says: Happy birthday!",
    );
    expect(r3.toolCalls.map((t) => t.name), r3.message.content).toEqual(["prepare_florist_order"]);
    expect(r3.pendingAction?.summary.totals?.at(-1)?.value).toBe("$81.99");

    const r4 = await say("Yes, place the order");
    const order = await services.db.floristOrder.findFirstOrThrow({ include: { items: true } });
    expect(order.totalCents).toBe(8199);
    expect(order.giftMessage).toBe("Happy birthday!");
    expect(r4.confirmation?.reference).toBe(order.orderNumber);
    expect((await services.db.flower.findUniqueOrThrow({ where: { sku: "LILY-WHT" } })).stockQuantity).toBe(32);
  });

  it("reports insufficient stock instead of taking the order", async () => {
    const say = conversation();
    await say("show me your flowers");
    const reply = await say("I want 20 peonies");
    expect(reply.message.content).toMatch(/Not enough stock: Peony \(requested 20, available 5\)/);
    expect(reply.pendingAction).toBeNull();
  });
});
