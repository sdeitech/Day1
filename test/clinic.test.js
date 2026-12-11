import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/store.js';
import * as clinic from '../src/clinic.js';

const NOW = new Date(2026, 11, 14, 8, 0); // Monday 2026-12-14 08:00
const MON = '2026-12-14';
const fresh = () => new Store(null);
const book = (store, over = {}) => clinic.bookAppointment(store, {
  doctor_id: 'DOC-GP1', date: MON, time: '09:00', patient_name: 'Asha Patel', phone: '+1 555 010 0001', reason: 'Fever', ...over,
}, NOW);

test('NOW is a Monday', () => assert.equal(NOW.getDay(), 1));

test('resolves specialties from symptoms and names', () => {
  const s = fresh();
  assert.equal(clinic.resolveSpecialty(s, 'skin rash'), 'Dermatologist');
  assert.equal(clinic.resolveSpecialty(s, 'my teeth hurt'), 'Dentist');
  assert.equal(clinic.resolveSpecialty(s, 'ENT'), 'ENT Specialist');
  assert.equal(clinic.resolveSpecialty(s, 'dermatology'), 'Dermatologist');
  assert.equal(clinic.resolveSpecialty(s, 'zzz'), null);
});

test('findDoctors filters by specialty and name', () => {
  const s = fresh();
  assert.equal(clinic.findDoctors(s, { specialty: 'heart' }).doctors[0].doctor_id, 'DOC-CAR1');
  assert.equal(clinic.findDoctors(s, { doctor_name: 'Dr. Rao' }).doctors[0].doctor_id, 'DOC-GP1');
  assert.match(clinic.findDoctors(s, { specialty: 'zzz' }).note, /Available/);
});

test('availability respects hours, working days and past times', () => {
  const s = fresh();
  const gp = clinic.checkDoctorAvailability(s, { doctor_id: 'DOC-GP1', date: MON }, NOW);
  assert.equal(gp.available_times.length, 16);
  assert.equal(gp.available_times[0], '09:00');
  assert.equal(gp.available_times.at(-1), '16:30');
  const derm = clinic.checkDoctorAvailability(s, { doctor_id: 'DOC-DER1', date: MON }, NOW);
  assert.deepEqual(derm.available_times, []);
  assert.match(derm.note, /does not work on Mondays/);
  const late = clinic.checkDoctorAvailability(s, { doctor_id: 'DOC-GP1', date: MON }, new Date(2026, 11, 14, 16, 10));
  assert.deepEqual(late.available_times, ['16:30']);
});

test('booking validates and prevents double booking', () => {
  const s = fresh();
  const a = book(s);
  assert.match(a.appointment_id, /^APT-[0-9A-F]{6}$/);
  assert.equal(a.phone, '15550100001');
  assert.throws(() => book(s, { phone: '5550109999' }), /already booked.*Free times/);
  assert.throws(() => book(s, { doctor_id: 'DOC-PED1' }), /already has appointment/);
  assert.throws(() => book(s, { date: '2026-12-13' }), /in the past/);
  assert.throws(() => book(s, { date: '2027-06-01' }), /up to 60 days/);
  assert.throws(() => book(s, { time: '09:10' }), /not a bookable slot/);
  assert.throws(() => book(s, { doctor_id: 'DOC-DER1', time: '10:00' }), /does not see patients on Mondays/);
  assert.throws(() => book(s, { phone: '12' , time: '10:00'}), /valid phone/);
  assert.throws(() => book(s, { doctor_id: 'NOPE' }), /Unknown doctor/);
  assert.equal(book(s, { time: '2:30 pm', phone: '5550102222' }).time, '14:30');
});

test('reschedule, cancel and list', () => {
  const s = fresh();
  const a = book(s);
  assert.throws(() => clinic.cancelAppointment(s, { appointment_id: a.appointment_id, phone: '0000000000' }, NOW), /No appointment/);
  const moved = clinic.rescheduleAppointment(s, { appointment_id: a.appointment_id, phone: '15550100001', new_date: MON, new_time: '11:00' }, NOW);
  assert.equal(moved.time, '11:00');
  assert.deepEqual(moved.previous, { date: MON, time: '09:00' });
  assert.equal(clinic.listAppointments(s, { phone: '+1 (555) 010-0001' }, NOW).appointments.length, 1);
  clinic.cancelAppointment(s, { appointment_id: a.appointment_id.toLowerCase(), phone: '15550100001' }, NOW);
  assert.ok(clinic.checkDoctorAvailability(s, { doctor_id: 'DOC-GP1', date: MON }, NOW).available_times.includes('11:00'));
  assert.throws(() => clinic.cancelAppointment(s, { appointment_id: a.appointment_id, phone: '15550100001' }, NOW), /already cancelled/);
  assert.equal(clinic.listAppointments(s, { phone: '15550100001' }, NOW).appointments.length, 0);
});

test('earliest slots honour specialty and time filters', () => {
  const s = fresh();
  const r = clinic.findEarliestSlots(s, { specialty: 'dentist', earliest_time: '15:00', limit: 3 }, NOW);
  assert.equal(r.slots.length, 3);
  assert.deepEqual(r.slots.map((x) => x.time), ['15:00', '15:30', '16:00']);
  assert.ok(r.slots.every((x) => x.doctor_id === 'DOC-DEN1' && x.date === MON));
  const derm = clinic.findEarliestSlots(s, { specialty: 'skin', limit: 1 }, NOW);
  assert.equal(derm.slots[0].date, '2026-12-15'); // Tuesday
});
