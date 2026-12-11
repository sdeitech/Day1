/**
 * Tiny CLI used by tests/persistence.test.ts to prove durability ACROSS
 * PROCESSES. Each invocation is a fresh Node process opening the same database
 * file, which is the only honest way to test that a booking really persisted.
 *
 *   DATABASE_PATH=/tmp/x.db tsx tests/fixtures/dbcli.ts book
 *   DATABASE_PATH=/tmp/x.db tsx tests/fixtures/dbcli.ts read
 */

import {
  countAppointments,
  createAppointment,
  findDoctors,
  getAppointment,
  openSlots,
} from "../../src/agent/execution/clinic/data.js";

const command = process.argv[2];

if (command === "book") {
  const doctor = findDoctors({ specialty: "Dentist", city: "Pune" })[0]!;
  const slot = openSlots(doctor.id)[0]!;
  const result = createAppointment({
    doctorId: doctor.id,
    slotId: slot.slotId,
    patientName: "Satyam",
    reason: "toothache",
  });
  console.log(JSON.stringify(result.ok ? { ok: true, id: result.appointment.id, slotId: slot.slotId } : result));
} else if (command === "rebook") {
  // Attempt to take the slot booked by a previous process.
  const slotId = process.argv[3]!;
  const doctorId = slotId.split("_").slice(1, 3).join("_");
  console.log(JSON.stringify(createAppointment({ doctorId, slotId, patientName: "Imposter", reason: "x" })));
} else if (command === "read") {
  const id = process.argv[3];
  console.log(
    JSON.stringify({
      count: countAppointments(),
      appointment: id ? (getAppointment(id) ?? null) : null,
    }),
  );
} else {
  console.error("usage: dbcli.ts book|rebook <slotId>|read <id>");
  process.exit(1);
}
