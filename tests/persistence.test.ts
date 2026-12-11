/**
 * Durability tests — the ones that prove bookings are REAL.
 *
 * Every step runs in its own Node process against the same database file. An
 * in-process test could pass with data that only ever lived in RAM; this cannot.
 */

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

function runInFreshProcess(dbPath: string, ...args: string[]): any {
  const out = execFileSync("npx", ["tsx", "tests/fixtures/dbcli.ts", ...args], {
    env: { ...process.env, DATABASE_PATH: dbPath },
    encoding: "utf8",
    cwd: process.cwd(),
  });
  return JSON.parse(out.trim().split("\n").at(-1)!);
}

describe("bookings are durable", () => {
  test("an appointment survives a process restart", () => {
    const dir = mkdtempSync(join(tmpdir(), "booking-db-"));
    const dbPath = join(dir, "bookings.db");
    try {
      // Process 1 — book.
      const booked = runInFreshProcess(dbPath, "book");
      assert.equal(booked.ok, true, "first process should book successfully");
      assert.match(booked.id, /^apt_\d{4}$/);
      assert.ok(existsSync(dbPath), "a real database file should exist on disk");

      // Process 2 — a brand new Node process reads it back.
      const read = runInFreshProcess(dbPath, "read", booked.id);
      assert.equal(read.count, 1, "the booking should still be there after restart");
      assert.ok(read.appointment, "the appointment should be readable in a new process");
      assert.equal(read.appointment.patientName, "Satyam");
      assert.equal(read.appointment.slotId, booked.slotId);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("the DATABASE refuses a double-booking across processes", () => {
    const dir = mkdtempSync(join(tmpdir(), "booking-db-"));
    const dbPath = join(dir, "bookings.db");
    try {
      const booked = runInFreshProcess(dbPath, "book");
      assert.equal(booked.ok, true);

      // A different process, with no knowledge of the first, tries the same slot.
      // The UNIQUE constraint on appointments.slot_id is what stops it — not any
      // in-memory flag, which would not exist in this process at all.
      const second = runInFreshProcess(dbPath, "rebook", booked.slotId);
      assert.equal(second.ok, false, "the second process must not get the slot");
      assert.match(second.error, /already taken/);

      const read = runInFreshProcess(dbPath, "read", booked.id);
      assert.equal(read.count, 1, "exactly one appointment should exist");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a booked slot disappears from availability in a later process", () => {
    const dir = mkdtempSync(join(tmpdir(), "booking-db-"));
    const dbPath = join(dir, "bookings.db");
    try {
      const booked = runInFreshProcess(dbPath, "book");
      const again = runInFreshProcess(dbPath, "book"); // takes the NEXT free slot
      assert.equal(again.ok, true);
      assert.notEqual(again.slotId, booked.slotId, "availability must exclude the taken slot");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
