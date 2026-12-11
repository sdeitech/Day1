/**
 * Offline tests: booking rules and the agent loop (with a fake model client).
 *
 * Run:  npm test
 */

import { test, describe, beforeEach } from "node:test";
import assert from "node:assert/strict";
import type Anthropic from "@anthropic-ai/sdk";
import * as db from "./clinic_db.ts";
import { runTool } from "./tools.ts";
import { ClinicAgent } from "./agent.ts";
import { createApp } from "./server.ts";

const NOW = new Date(2026, 11, 14, 8, 0); // Monday 2026-12-14, 08:00 local

describe("booking rules", () => {
  let conn: db.DB;
  let pid: number;
  beforeEach(() => {
    conn = db.connect(":memory:");
    pid = db.registerPatient(conn, "Test Patient", "9990001111", "1990-05-01").patient_id;
  });

  test("availability and booking", () => {
    let slots = db.checkAvailability(conn, 1, "2026-12-14", NOW).free_slots;
    assert.equal(slots[0], "2026-12-14 09:00");
    db.bookAppointment(conn, pid, 1, "2026-12-14 09:00", "fever", NOW);
    slots = db.checkAvailability(conn, 1, "2026-12-14", NOW).free_slots;
    assert.ok(!slots.includes("2026-12-14 09:00"));
  });

  test("no double booking", () => {
    db.bookAppointment(conn, pid, 1, "2026-12-14 09:00", "a", NOW);
    assert.throws(() => db.bookAppointment(conn, pid, 1, "2026-12-14 09:00", "b", NOW), db.BookingError);
  });

  test("rejects off day and past", () => {
    // Cardiologist (id 2) does not work Tuesdays.
    assert.deepEqual(db.checkAvailability(conn, 2, "2026-12-15", NOW).free_slots, []);
    assert.throws(() => db.checkAvailability(conn, 1, "2026-12-01", NOW), db.BookingError);
  });

  test("rejects impossible dates", () => {
    assert.throws(() => db.checkAvailability(conn, 1, "2026-02-30", NOW), db.BookingError);
  });

  test("cancel and reschedule", () => {
    const a = db.bookAppointment(conn, pid, 1, "2026-12-14 09:00", "x", NOW);
    const moved = db.rescheduleAppointment(conn, a.appointment_id, pid, "2026-12-14 10:00", NOW);
    assert.equal(moved.start, "2026-12-14 10:00");
    db.cancelAppointment(conn, a.appointment_id, pid);
    assert.throws(() => db.cancelAppointment(conn, a.appointment_id, pid), db.BookingError);
  });

  test("other patient's appointment is protected", () => {
    const a = db.bookAppointment(conn, pid, 1, "2026-12-14 09:00", "x", NOW);
    const other = db.registerPatient(conn, "Other", "8880002222", "1985-01-01").patient_id;
    assert.throws(() => db.cancelAppointment(conn, a.appointment_id, other), db.BookingError);
  });

  test("runTool reports errors", () => {
    const [text, isError] = runTool(conn, "check_availability", { doctor_id: 99, date: "2030-01-01" });
    assert.ok(isError);
    assert.match(JSON.parse(text).error, /No doctor/);
  });
});

/** Replays scripted responses and records what the agent sent. */
function fakeClient(responses: object[]) {
  const calls: any[] = [];
  const client = {
    beta: {
      messages: {
        create: async (params: unknown) => {
          calls.push(params);
          return responses.shift();
        },
      },
    },
  } as unknown as Anthropic;
  return { client, calls };
}

const toolUse = (id: string, name: string, input: object) => ({ type: "tool_use", id, name, input });

describe("agent loop", () => {
  test("tool loop and approval gate", async () => {
    const conn = db.connect(":memory:");
    const { client, calls } = fakeClient([
      { stop_reason: "tool_use", content: [toolUse("t1", "list_doctors", { specialty: "Cardio" })] },
      {
        stop_reason: "tool_use",
        content: [toolUse("t2", "register_patient", { name: "A", phone: "1", dob: "2000-01-01" })],
      },
      { stop_reason: "end_turn", content: [{ type: "text", text: "Done." }] },
    ]);
    const agent = new ClinicAgent(client, conn, () => false);
    assert.equal(await agent.send("hi"), "Done.");

    // list_doctors ran without approval; register_patient was declined and not executed.
    const first = (agent.messages[2].content as any[])[0];
    assert.equal(first.is_error, false);
    assert.match(first.content, /Vikram/);
    const declined = (agent.messages[4].content as any[])[0];
    assert.equal(declined.is_error, true);
    assert.equal(db.findPatient(conn, "1").found, false);
    assert.equal(calls[0].model, "claude-opus-5-5");
  });

  test("web API pauses for confirmation, then books", async () => {
    const conn = db.connect(":memory:");
    // Tomorrow 10:00 with the General Physician, so the slot is always in the future.
    const t = new Date();
    t.setDate(t.getDate() + 1);
    while ((t.getDay() + 6) % 7 === 6) t.setDate(t.getDate() + 1); // Dr. Rao is off on Sundays
    const slot = `${db.fmtDate(t)} 10:00`;
    const pid = db.registerPatient(conn, "Web Patient", "7770001111", "1990-01-01").patient_id;
    const { client } = fakeClient([
      {
        stop_reason: "tool_use",
        content: [toolUse("t1", "book_appointment", { patient_id: pid, doctor_id: 1, start: slot, reason: "check-up" })],
      },
      { stop_reason: "end_turn", content: [{ type: "text", text: "Booked!" }] },
    ]);
    const server = createApp(conn, () => client).listen(0);
    await new Promise((r) => server.once("listening", r));
    const base = `http://127.0.0.1:${(server.address() as any).port}`;
    const post = async (path: string, body: object) =>
      (await fetch(base + path, { method: "POST", body: JSON.stringify(body) })).json();
    try {
      const first = await post("/api/chat", { text: "book me in" });
      assert.equal(first.event.type, "approval");
      assert.equal(first.event.action.title, "Book appointment");
      assert.deepEqual(first.event.action.details[0], ["Doctor", "Dr. Asha Rao"]);
      assert.equal(db.listPatientAppointments(conn, pid).length, 0); // nothing booked before confirming

      const second = await post("/api/approve", { sessionId: first.sessionId, allow: true });
      assert.deepEqual(second.event, { type: "reply", text: "Booked!" });
      assert.equal(db.listPatientAppointments(conn, pid)[0].start, slot);
    } finally {
      server.close();
    }
  });

  test("refusal", async () => {
    const { client } = fakeClient([{ stop_reason: "refusal", content: [] }]);
    const agent = new ClinicAgent(client, db.connect(":memory:"), () => true);
    assert.match(await agent.send("..."), /front desk/);
  });
});
