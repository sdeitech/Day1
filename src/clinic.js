// Clinic appointments service. Pure business rules — no AI code.
// Every function: (store, args, now = new Date()) → plain object, or throws BookingError.
import { config } from './config.js';
import {
  BookingError, DAY_NAMES, addDays, cleanText, hhmm, newId, normalizePhone,
  nowParts, parseDate, parseTime, toMinutes, weekday, weekdayName,
} from './common.js';

const SLOT = config.slotMinutes;

export const SPECIALTY_ALIASES = {
  'General Physician': ['general', 'gp', 'physician', 'family', 'fever', 'cold', 'flu', 'cough', 'checkup', 'check-up', 'infection', 'headache'],
  Dentist: ['dental', 'dentist', 'tooth', 'teeth', 'gum', 'cavity', 'braces'],
  Dermatologist: ['derma', 'skin', 'rash', 'acne', 'hair', 'eczema', 'mole'],
  Pediatrician: ['pediatric', 'paediatric', 'child', 'children', 'kid', 'baby', 'infant', 'toddler'],
  Cardiologist: ['cardio', 'heart', 'blood pressure', 'bp', 'palpitation', 'cholesterol'],
  Orthopedist: ['ortho', 'bone', 'joint', 'fracture', 'knee', 'back pain', 'spine', 'sprain', 'shoulder'],
  'ENT Specialist': ['ent', 'ear', 'nose', 'throat', 'sinus', 'tonsil', 'hearing'],
  Gynecologist: ['gyn', 'gynae', 'women', 'pregnan', 'period', 'obstetric'],
  Psychiatrist: ['psych', 'mental', 'anxiety', 'depress', 'stress', 'insomnia', 'sleep'],
};

export const listSpecialties = (store) => [...new Set(store.data.doctors.map((d) => d.specialty))].sort();

/** Map a specialty name, symptom or body area to a specialty, or null. */
export function resolveSpecialty(store, term) {
  const t = String(term ?? '').trim().toLowerCase();
  if (!t) return null;
  const specialties = listSpecialties(store);
  if (t.length >= 4) {
    const direct = specialties.find((s) => s.toLowerCase().includes(t) || t.includes(s.toLowerCase()));
    if (direct) return direct;
  }
  const words = t.match(/[a-z-]+/g) ?? [];
  for (const [specialty, aliases] of Object.entries(SPECIALTY_ALIASES)) {
    if (!specialties.includes(specialty)) continue;
    const hit = aliases.some((a) =>
      a.includes(' ') ? t.includes(a) : a.length <= 3 ? words.includes(a) : words.some((w) => w.startsWith(a)));
    if (hit) return specialty;
  }
  return null;
}

const doctorView = (d) => ({
  doctor_id: d.id, name: d.name, specialty: d.specialty, clinic: d.clinic,
  fee: d.fee, currency: config.currency,
  working_days: d.workDays.map((i) => DAY_NAMES[i]), hours: `${d.start}-${d.end}`, about: d.bio,
});

function getDoctor(store, id) {
  const key = String(id ?? '').trim().toUpperCase();
  const doc = store.data.doctors.find((d) => d.id === key);
  if (!doc) throw new BookingError(`Unknown doctor ID '${id}'. Use find_doctors to get valid IDs.`);
  return doc;
}

const schedule = (doc, date) => {
  if (!doc.workDays.includes(weekday(date))) return [];
  const out = [];
  for (let t = toMinutes(doc.start); t + SLOT <= toMinutes(doc.end); t += SLOT) out.push(t);
  return out;
};

function checkDay(date, now) {
  const today = nowParts(now).date;
  if (date < today) throw new BookingError(`${date} is in the past. Today is ${today}.`);
  const last = addDays(today, config.clinicHorizonDays);
  if (date > last) throw new BookingError(`Appointments can be booked up to ${config.clinicHorizonDays} days ahead (until ${last}).`);
}

const booked = (store) => store.data.appointments.filter((a) => a.status === 'booked');

function freeTimes(store, doc, date, now) {
  const n = nowParts(now);
  const taken = new Set(booked(store).filter((a) => a.doctorId === doc.id && a.date === date).map((a) => a.time));
  return schedule(doc, date)
    .filter((t) => !(date === n.date && t <= n.minutes) && !taken.has(hhmm(t)))
    .map(hhmm);
}

function alternativesText(store, doc, date, now) {
  const free = freeTimes(store, doc, date, now);
  return free.length
    ? `Free times with ${doc.name} that day: ${free.slice(0, 6).join(', ')}.`
    : `${doc.name} has no free times that day — try find_earliest_slots.`;
}

/** Validate a slot for a doctor; returns "HH:MM". Throws with helpful alternatives. */
function validateSlot(store, doc, date, timeValue, now) {
  checkDay(date, now);
  const minutes = parseTime(timeValue);
  const slots = schedule(doc, date);
  if (!slots.length) {
    throw new BookingError(`${doc.name} does not see patients on ${weekdayName(date)}s. Working days: ${doc.workDays.map((i) => DAY_NAMES[i]).join(', ')}.`);
  }
  if (!slots.includes(minutes)) {
    throw new BookingError(`${hhmm(minutes)} is not a bookable slot for ${doc.name} (hours ${doc.start}-${doc.end}, every ${SLOT} minutes). ${alternativesText(store, doc, date, now)}`);
  }
  const n = nowParts(now);
  if (date === n.date && minutes <= n.minutes) {
    throw new BookingError(`${hhmm(minutes)} today has already passed. ${alternativesText(store, doc, date, now)}`);
  }
  return hhmm(minutes);
}

const appointmentView = (store, a) => {
  const doc = getDoctor(store, a.doctorId);
  return {
    appointment_id: a.id, status: a.status, doctor_id: doc.id, doctor: doc.name, specialty: doc.specialty,
    clinic: doc.clinic, date: a.date, weekday: weekdayName(a.date), time: a.time,
    patient_name: a.patientName, phone: a.phone, reason: a.reason, fee: doc.fee, currency: config.currency,
  };
};

function findOwned(store, appointmentId, phone) {
  const id = String(appointmentId ?? '').trim().toUpperCase();
  const p = normalizePhone(phone);
  const appt = store.data.appointments.find((a) => a.id === id && a.phone === p);
  if (!appt) throw new BookingError(`No appointment ${id || '(blank)'} found for that phone number. Use get_my_appointments to look it up.`);
  return appt;
}

// ───────────────────────────── public API (one per tool) ─────────────────────────────

export function findDoctors(store, { specialty, doctor_name } = {}) {
  let resolved = null;
  if (specialty && String(specialty).trim()) {
    resolved = resolveSpecialty(store, specialty);
    if (!resolved) {
      return { doctors: [], note: `No specialty matches '${specialty}'. Available: ${listSpecialties(store).join(', ')}. If unsure, suggest a General Physician.` };
    }
  }
  const nameKey = String(doctor_name ?? '').trim().toLowerCase().replace(/^dr\.?\s*/, '');
  const doctors = store.data.doctors
    .filter((d) => (!resolved || d.specialty === resolved) && (!nameKey || d.name.toLowerCase().includes(nameKey)))
    .map(doctorView);
  return resolved ? { matched_specialty: resolved, doctors } : { doctors };
}

export function checkDoctorAvailability(store, { doctor_id, date }, now = new Date()) {
  const doc = getDoctor(store, doctor_id);
  const day = parseDate(date);
  checkDay(day, now);
  const result = { doctor_id: doc.id, doctor: doc.name, date: day, weekday: weekdayName(day), available_times: freeTimes(store, doc, day, now) };
  if (!schedule(doc, day).length) {
    result.note = `${doc.name} does not work on ${weekdayName(day)}s. Working days: ${doc.workDays.map((i) => DAY_NAMES[i]).join(', ')}.`;
  }
  return result;
}

export function findEarliestSlots(store, { specialty, doctor_id, from_date, earliest_time, latest_time, limit = 5 } = {}, now = new Date()) {
  let doctors;
  if (doctor_id) doctors = [getDoctor(store, doctor_id)];
  else if (specialty) {
    const resolved = resolveSpecialty(store, specialty);
    if (!resolved) throw new BookingError(`No specialty matches '${specialty}'. Available: ${listSpecialties(store).join(', ')}.`);
    doctors = store.data.doctors.filter((d) => d.specialty === resolved);
  } else doctors = store.data.doctors;

  const today = nowParts(now).date;
  const start = from_date ? parseDate(from_date) : today;
  checkDay(start, now);
  const lo = earliest_time ? parseTime(earliest_time) : null;
  const hi = latest_time ? parseTime(latest_time) : null;
  const max = Math.max(1, Math.min(Number(limit) || 5, 10));
  const lastDay = [addDays(start, 14), addDays(today, config.clinicHorizonDays)].sort()[0];

  const slots = [];
  for (let day = start; day <= lastDay && slots.length < max; day = addDays(day, 1)) {
    const daySlots = [];
    for (const doc of doctors) {
      for (const t of freeTimes(store, doc, day, now)) {
        const m = toMinutes(t);
        if ((lo !== null && m < lo) || (hi !== null && m > hi)) continue;
        daySlots.push({ doctor_id: doc.id, doctor: doc.name, specialty: doc.specialty, clinic: doc.clinic, fee: doc.fee, date: day, weekday: weekdayName(day), time: t });
      }
    }
    daySlots.sort((a, b) => a.time.localeCompare(b.time) || a.doctor.localeCompare(b.doctor));
    slots.push(...daySlots.slice(0, max - slots.length));
  }
  const result = { slots, searched_until: lastDay };
  if (!slots.length) result.note = 'No free slots in that range. Try a later date or wider time range.';
  return result;
}

export function bookAppointment(store, { doctor_id, date, time, patient_name, phone, reason }, now = new Date()) {
  const doc = getDoctor(store, doctor_id);
  const day = parseDate(date);
  const slot = validateSlot(store, doc, day, time, now);
  const patientName = cleanText(patient_name, 'Patient name', { max: 80, min: 2 });
  const p = normalizePhone(phone);
  const why = cleanText(reason, 'Reason', { max: 200, required: false });

  const active = booked(store);
  const clash = active.find((a) => a.phone === p && a.date === day && a.time === slot);
  if (clash) throw new BookingError(`This phone number already has appointment ${clash.id} at ${slot} on ${day}.`);
  if (active.some((a) => a.doctorId === doc.id && a.date === day && a.time === slot)) {
    throw new BookingError(`Sorry, ${slot} on ${day} is already booked with ${doc.name}. ${alternativesText(store, doc, day, now)}`);
  }

  const appt = {
    id: newId('APT'), doctorId: doc.id, date: day, time: slot, patientName, phone: p, reason: why,
    status: 'booked', createdAt: nowParts(now).stamp,
  };
  store.data.appointments.push(appt);
  store.save();
  return { ...appointmentView(store, appt), note: 'Please arrive 10 minutes early and bring any previous reports.' };
}

export function rescheduleAppointment(store, { appointment_id, phone, new_date, new_time }, now = new Date()) {
  const appt = findOwned(store, appointment_id, phone);
  if (appt.status !== 'booked') throw new BookingError(`Appointment ${appt.id} is ${appt.status} and cannot be rescheduled.`);
  if (`${appt.date}T${appt.time}` <= nowParts(now).stamp) throw new BookingError(`Appointment ${appt.id} has already taken place.`);
  const doc = getDoctor(store, appt.doctorId);
  const day = parseDate(new_date);
  const slot = validateSlot(store, doc, day, new_time, now);
  if (day === appt.date && slot === appt.time) throw new BookingError(`Appointment ${appt.id} is already at ${slot} on ${day}.`);
  const active = booked(store).filter((a) => a.id !== appt.id);
  if (active.some((a) => a.doctorId === doc.id && a.date === day && a.time === slot)) {
    throw new BookingError(`Sorry, ${slot} on ${day} is already booked with ${doc.name}. ${alternativesText(store, doc, day, now)}`);
  }
  if (active.some((a) => a.phone === appt.phone && a.date === day && a.time === slot)) {
    throw new BookingError(`This phone number already has another appointment at ${slot} on ${day}.`);
  }
  const previous = { date: appt.date, time: appt.time };
  appt.date = day;
  appt.time = slot;
  store.save();
  return { ...appointmentView(store, appt), previous };
}

export function cancelAppointment(store, { appointment_id, phone }, now = new Date()) {
  const appt = findOwned(store, appointment_id, phone);
  if (appt.status !== 'booked') throw new BookingError(`Appointment ${appt.id} is already ${appt.status}.`);
  if (`${appt.date}T${appt.time}` <= nowParts(now).stamp) throw new BookingError(`Appointment ${appt.id} has already taken place and cannot be cancelled.`);
  appt.status = 'cancelled';
  store.save();
  return appointmentView(store, appt);
}

export function listAppointments(store, { phone }, now = new Date()) {
  const p = normalizePhone(phone);
  const stamp = nowParts(now).stamp;
  const appointments = store.data.appointments
    .filter((a) => a.phone === p && a.status === 'booked' && `${a.date}T${a.time}` > stamp)
    .sort((a, b) => `${a.date}T${a.time}`.localeCompare(`${b.date}T${b.time}`))
    .map((a) => appointmentView(store, a));
  return appointments.length ? { appointments } : { appointments, note: 'No upcoming appointments for this phone number.' };
}
