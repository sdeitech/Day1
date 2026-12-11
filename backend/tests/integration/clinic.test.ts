import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { createBookingAgent } from "../../src/agents/index.js";
import { createServices } from "../../src/services/index.js";
import type { Services } from "../../src/services/index.js";
import { AppError } from "../../src/utils/errors.js";
import { doctorByName, MONDAY, resetDatabase, SUNDAY, TUESDAY } from "../helpers/db.js";

const patient = { fullName: "Jane Doe", phone: "+1 555 010 2030", email: "jane@example.com" };
const otherPatient = { fullName: "John Roe", phone: "+1 555 999 0000" };

let services: Services;
let hartId: string;

beforeEach(async () => {
  const db = await resetDatabase();
  services = createServices(db);
  hartId = (await doctorByName("Hart")).id;
});

describe("doctors and availability", () => {
  it("lists doctors and specializations with backend-formatted fees", async () => {
    const doctors = await services.clinic.listDoctors();
    expect(doctors).toHaveLength(5);
    const cardio = await services.clinic.listDoctors({ specialization: "cardio" });
    expect(cardio.map((d) => d.fullName)).toEqual(["Dr. Rohan Mehta"]);
    expect(cardio[0]?.consultationFee).toBe("$120.00");
    const specs = await services.clinic.listSpecializations();
    expect(specs.find((s) => s.name === "Cardiology")?.doctorCount).toBe(1);
  });

  it("generates slots from the weekly schedule and skips past times", async () => {
    const { slots } = await services.clinic.getAvailability(hartId, MONDAY);
    // Monday 09:00-12:00 and 13:00-17:00 in 30 minute slots; "now" is 08:00.
    expect(slots).toHaveLength(14);
    expect(slots[0]?.startsAt).toBe(`${MONDAY}T09:00`);
    expect(slots.some((s) => s.startsAt === `${MONDAY}T12:00`)).toBe(false);
  });

  it("returns no slots on a day the doctor does not work", async () => {
    const { slots } = await services.clinic.getAvailability(hartId, SUNDAY);
    expect(slots).toEqual([]);
  });

  it("rejects past dates and unknown doctors", async () => {
    await expect(services.clinic.getAvailability(hartId, "2026-12-01")).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(services.clinic.getAvailability("00000000-0000-4000-8000-000000000000", MONDAY)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("excludes doctor time off", async () => {
    await services.db.doctorTimeOff.create({
      data: { doctorId: hartId, startsAt: new Date(`${MONDAY}T09:00:00Z`), endsAt: new Date(`${MONDAY}T12:00:00Z`), reason: "Conference" },
    });
    const { slots } = await services.clinic.getAvailability(hartId, MONDAY);
    expect(slots[0]?.startsAt).toBe(`${MONDAY}T13:00`);
  });
});

describe("booking and double-booking prevention", () => {
  it("books a free slot and removes it from availability", async () => {
    const { appointment } = await services.clinic.bookAppointment({ doctorId: hartId, startsAt: `${MONDAY}T10:00`, patient });
    expect(appointment.referenceCode).toMatch(/^DEMO-CW-[A-Z2-9]{6}$/);
    expect(appointment.status).toBe("BOOKED");
    expect(appointment.isDemo).toBe(true);
    expect(appointment.patient.phone).not.toContain("555"); // masked in responses
    const { slots } = await services.clinic.getAvailability(hartId, MONDAY);
    expect(slots.some((s) => s.startsAt === `${MONDAY}T10:00`)).toBe(false);
  });

  it("refuses a slot that is already taken", async () => {
    await services.clinic.bookAppointment({ doctorId: hartId, startsAt: `${MONDAY}T10:00`, patient });
    const attempt = services.clinic.bookAppointment({ doctorId: hartId, startsAt: `${MONDAY}T10:00`, patient: otherPatient });
    await expect(attempt).rejects.toMatchObject({ code: "SLOT_UNAVAILABLE", status: 409 });
  });

  it("refuses times that are not slots (off-grid, outside hours, in the past)", async () => {
    for (const startsAt of [`${MONDAY}T10:10`, `${MONDAY}T12:30`, `${MONDAY}T07:00`, `${SUNDAY}T10:00`]) {
      await expect(services.clinic.bookAppointment({ doctorId: hartId, startsAt, patient })).rejects.toMatchObject({ code: "SLOT_UNAVAILABLE" });
    }
  });

  it("lets exactly one of many concurrent requests win the same slot", async () => {
    const attempts = await Promise.allSettled(
      Array.from({ length: 6 }, (_, i) =>
        services.clinic.bookAppointment({ doctorId: hartId, startsAt: `${MONDAY}T11:00`, patient: { fullName: `Patient ${i}`, phone: `+1555000100${i}` } }),
      ),
    );
    expect(attempts.filter((a) => a.status === "fulfilled")).toHaveLength(1);
    for (const failed of attempts.filter((a): a is PromiseRejectedResult => a.status === "rejected")) {
      expect(failed.reason).toBeInstanceOf(AppError);
      expect((failed.reason as AppError).code).toBe("SLOT_UNAVAILABLE");
    }
    expect(await services.db.appointment.count({ where: { doctorId: hartId, status: "BOOKED" } })).toBe(1);
  });

  it("prevents a patient from holding two appointments at the same time", async () => {
    const mehta = await doctorByName("Mehta");
    await services.clinic.bookAppointment({ doctorId: hartId, startsAt: `${MONDAY}T10:00`, patient });
    await expect(services.clinic.bookAppointment({ doctorId: mehta.id, startsAt: `${MONDAY}T10:00`, patient })).rejects.toMatchObject({
      code: "DUPLICATE_APPOINTMENT",
    });
  });

  it("is idempotent: the same key returns the original appointment", async () => {
    const input = { doctorId: hartId, startsAt: `${MONDAY}T09:30`, patient, idempotencyKey: "test-key-123456" };
    const first = await services.clinic.bookAppointment(input);
    const second = await services.clinic.bookAppointment(input);
    expect(second.replayed).toBe(true);
    expect(second.appointment.referenceCode).toBe(first.appointment.referenceCode);
    expect(await services.db.appointment.count()).toBe(1);
  });
});

describe("reschedule, cancel and track", () => {
  it("reschedules to a free slot and releases the old one", async () => {
    const { appointment } = await services.clinic.bookAppointment({ doctorId: hartId, startsAt: `${MONDAY}T10:00`, patient });
    const moved = await services.clinic.rescheduleAppointment({ referenceCode: appointment.referenceCode, phone: patient.phone, newStartsAt: `${TUESDAY}T14:00` });
    expect(moved.status).toBe("RESCHEDULED");
    expect(moved.startsAt).toBe(`${TUESDAY}T14:00`);
    const monday = await services.clinic.getAvailability(hartId, MONDAY);
    expect(monday.slots.some((s) => s.startsAt === `${MONDAY}T10:00`)).toBe(true);
  });

  it("cancels, frees the slot, and refuses to cancel twice", async () => {
    const { appointment } = await services.clinic.bookAppointment({ doctorId: hartId, startsAt: `${MONDAY}T10:00`, patient });
    const lookup = { referenceCode: appointment.referenceCode, phone: patient.phone };
    const cancelled = await services.clinic.cancelAppointment(lookup);
    expect(cancelled.status).toBe("CANCELLED");
    await expect(services.clinic.cancelAppointment(lookup)).rejects.toMatchObject({ code: "INVALID_STATE" });
    // The freed slot can be booked by someone else.
    const rebooked = await services.clinic.bookAppointment({ doctorId: hartId, startsAt: `${MONDAY}T10:00`, patient: otherPatient });
    expect(rebooked.appointment.status).toBe("BOOKED");
  });

  it("requires the matching phone number to look up an appointment", async () => {
    const { appointment } = await services.clinic.bookAppointment({ doctorId: hartId, startsAt: `${MONDAY}T10:00`, patient });
    const tracked = await services.clinic.trackAppointment({ referenceCode: appointment.referenceCode, phone: "+1 (555) 010-2030" });
    expect(tracked.referenceCode).toBe(appointment.referenceCode);
    await expect(services.clinic.trackAppointment({ referenceCode: appointment.referenceCode, phone: "+1 555 000 0000" })).rejects.toMatchObject({
      code: "VERIFICATION_FAILED",
    });
  });
});

describe("clinic REST API", () => {
  const app = () => createApp({ services, agent: createBookingAgent(services) });

  it("validates input with Zod", async () => {
    const res = await request(app()).get(`/api/clinic/doctors/${hartId}/availability`).query({ date: "04-01-2027" });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    const bad = await request(app()).get("/api/clinic/doctors/not-a-uuid");
    expect(bad.status).toBe(400);
  });

  it("requires an Idempotency-Key and replays retries without double booking", async () => {
    const body = { doctorId: hartId, startsAt: `${MONDAY}T13:00`, patient };
    const missing = await request(app()).post("/api/clinic/appointments").send(body);
    expect(missing.status).toBe(400);

    const first = await request(app()).post("/api/clinic/appointments").set("Idempotency-Key", "abc-12345678").send(body);
    expect(first.status).toBe(201);
    const retry = await request(app()).post("/api/clinic/appointments").set("Idempotency-Key", "abc-12345678").send(body);
    expect(retry.status).toBe(201);
    expect(retry.headers["idempotent-replayed"]).toBe("true");
    expect(retry.body.appointment.referenceCode).toBe(first.body.appointment.referenceCode);

    const conflict = await request(app())
      .post("/api/clinic/appointments")
      .set("Idempotency-Key", "abc-12345678")
      .send({ ...body, startsAt: `${MONDAY}T13:30` });
    expect(conflict.status).toBe(422);
    expect(conflict.body.error.code).toBe("IDEMPOTENCY_CONFLICT");

    const doubleBook = await request(app()).post("/api/clinic/appointments").set("Idempotency-Key", "other-key-999").send(body);
    expect(doubleBook.status).toBe(409);
    expect(doubleBook.body.error.code).toBe("SLOT_UNAVAILABLE");
  });

  it("tracks and cancels through the API", async () => {
    const created = await request(app())
      .post("/api/clinic/appointments")
      .set("Idempotency-Key", "track-key-0001")
      .send({ doctorId: hartId, startsAt: `${MONDAY}T14:00`, patient });
    const ref = created.body.appointment.referenceCode as string;
    const tracked = await request(app()).get(`/api/clinic/appointments/${ref}`).query({ phone: patient.phone });
    expect(tracked.status).toBe(200);
    const cancelled = await request(app()).post("/api/clinic/appointments/cancel").send({ referenceCode: ref, phone: patient.phone });
    expect(cancelled.body.appointment.status).toBe("CANCELLED");
  });
});
