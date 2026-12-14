import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { config, serviceById, staffById } from "./config.js";

const DB_PATH = path.resolve(process.cwd(), "data", "appointments.json");

function load() {
  try {
    return JSON.parse(fs.readFileSync(DB_PATH, "utf8"));
  } catch {
    return { appointments: [] };
  }
}

function save(db) {
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2));
}

const pad = (n) => String(n).padStart(2, "0");

export function parseDate(dateStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || "").trim());
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? null : d;
}

export function parseTime(timeStr) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(timeStr || "").trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

export const minutesToTime = (mins) => `${pad(Math.floor(mins / 60))}:${pad(mins % 60)}`;

export function todayISO() {
  const now = new Date();
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function overlaps(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd && bStart < aEnd;
}

export function listBookings({ date, staffId } = {}) {
  return load()
    .appointments.filter((a) => a.status === "booked")
    .filter((a) => (date ? a.date === date : true))
    .filter((a) => (staffId ? a.staffId === staffId : true));
}

export function getAvailableSlots({ date, serviceId, staffId }) {
  const day = parseDate(date);
  if (!day) return { error: `"${date}" is not a valid date. Use YYYY-MM-DD.` };

  const service = serviceById(serviceId);
  if (!service) return { error: `Unknown service "${serviceId}".` };

  const today = parseDate(todayISO());
  if (day < today) return { error: `${date} is in the past.` };

  const daysAhead = Math.round((day - today) / 86400000);
  if (daysAhead > config.maxDaysAhead) {
    return { error: `We only take bookings up to ${config.maxDaysAhead} days ahead.` };
  }

  if (!config.openDays.includes(day.getDay())) {
    return { date, slots: [], closed: true, reason: "The business is closed on this day." };
  }

  let candidates = config.staff.filter((s) => s.services.includes(serviceId));
  if (staffId) candidates = candidates.filter((s) => s.id === staffId);
  if (candidates.length === 0) {
    return { error: `No staff member offers "${service.name}"${staffId ? " with that preference" : ""}.` };
  }

  const booked = listBookings({ date });
  const openStart = config.openHour * 60;
  const openEnd = config.closeHour * 60;

  const nowMins =
    date === todayISO() ? new Date().getHours() * 60 + new Date().getMinutes() : -1;

  const slots = [];
  for (let start = openStart; start + service.minutes <= openEnd; start += config.slotMinutes) {
    if (start <= nowMins) continue;
    const end = start + service.minutes;

    const free = candidates.filter((staff) =>
      !booked.some(
        (b) =>
          b.staffId === staff.id &&
          overlaps(start, end, parseTime(b.time), parseTime(b.time) + b.minutes),
      ),
    );

    if (free.length > 0) {
      slots.push({
        time: minutesToTime(start),
        availableStaff: free.map((s) => ({ id: s.id, name: s.name })),
      });
    }
  }

  return { date, service: service.name, durationMinutes: service.minutes, slots };
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function validateCustomerDetails({ customerName, phone, email, dateOfBirth }) {
  if (!customerName || customerName.trim().split(/\s+/).length < 2) {
    return { error: "Need the customer's full name (first and last)." };
  }

  const digits = String(phone || "").replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 15) {
    return { error: `"${phone}" does not look like a valid phone number.` };
  }

  if (!EMAIL_RE.test(String(email || "").trim())) {
    return { error: `"${email}" does not look like a valid email address.` };
  }

  const dob = parseDate(dateOfBirth);
  if (!dob) return { error: `"${dateOfBirth}" is not a valid date of birth. Use YYYY-MM-DD.` };

  const now = new Date();
  if (dob > now) return { error: "Date of birth is in the future." };

  let age = now.getFullYear() - dob.getFullYear();
  const beforeBirthday =
    now.getMonth() < dob.getMonth() ||
    (now.getMonth() === dob.getMonth() && now.getDate() < dob.getDate());
  if (beforeBirthday) age -= 1;

  if (age > 120) return { error: `A date of birth of ${dateOfBirth} would make the patient ${age}.` };

  return { age };
}

export function createBooking({
  customerName,
  phone,
  email,
  dateOfBirth,
  serviceId,
  staffId,
  date,
  time,
  notes,
}) {
  const service = serviceById(serviceId);
  if (!service) return { error: `Unknown service "${serviceId}".` };

  const details = validateCustomerDetails({ customerName, phone, email, dateOfBirth });
  if (details.error) return details;

  const startMins = parseTime(time);
  if (startMins === null) return { error: `"${time}" is not a valid time. Use HH:MM in 24-hour format.` };

  const availability = getAvailableSlots({ date, serviceId, staffId });
  if (availability.error) return { error: availability.error };

  const slot = availability.slots?.find((s) => s.time === time);
  if (!slot) {
    return {
      error: `${time} on ${date} is not available for ${service.name}.`,
      alternatives: (availability.slots || []).slice(0, 5).map((s) => s.time),
    };
  }

  const chosen = staffId
    ? slot.availableStaff.find((s) => s.id === staffId)
    : slot.availableStaff[0];
  if (!chosen) return { error: `That staff member is not free at ${time} on ${date}.` };

  const db = load();
  const booking = {
    id: `APT-${crypto.randomBytes(3).toString("hex").toUpperCase()}`,
    customerName: customerName.trim(),
    phone: phone.trim(),
    email: email.trim(),
    dateOfBirth,
    age: details.age,
    serviceId,
    serviceName: service.name,
    staffId: chosen.id,
    staffName: chosen.name,
    date,
    time,
    minutes: service.minutes,
    notes: notes || null,
    status: "booked",
    createdAt: new Date().toISOString(),
  };
  db.appointments.push(booking);
  save(db);
  return { booked: true, booking };
}

export function findBookings({ bookingId, phone }) {
  const db = load();
  const matches = db.appointments.filter(
    (a) =>
      a.status === "booked" &&
      ((bookingId && a.id.toUpperCase() === String(bookingId).toUpperCase()) ||
        (phone && a.phone === phone)),
  );
  return matches;
}

export function cancelBooking({ bookingId }) {
  const db = load();
  const booking = db.appointments.find(
    (a) => a.id.toUpperCase() === String(bookingId || "").toUpperCase(),
  );
  if (!booking) return { error: `No appointment found with id "${bookingId}".` };
  if (booking.status === "cancelled") return { error: `${booking.id} is already cancelled.` };
  booking.status = "cancelled";
  booking.cancelledAt = new Date().toISOString();
  save(db);
  return { cancelled: true, booking };
}

export function rescheduleBooking({ bookingId, date, time }) {
  const existing = findBookings({ bookingId })[0];
  if (!existing) return { error: `No active appointment found with id "${bookingId}".` };

  const cancelled = cancelBooking({ bookingId });
  if (cancelled.error) return cancelled;

  const result = createBooking({
    customerName: existing.customerName,
    phone: existing.phone,
    email: existing.email,
    dateOfBirth: existing.dateOfBirth,
    serviceId: existing.serviceId,
    staffId: existing.staffId,
    date,
    time,
    notes: existing.notes,
  });

  if (result.error) {
    const db = load();
    const restore = db.appointments.find((a) => a.id === existing.id);
    restore.status = "booked";
    delete restore.cancelledAt;
    save(db);
    return { error: result.error, alternatives: result.alternatives, keptOriginal: existing };
  }

  return { rescheduled: true, from: { date: existing.date, time: existing.time }, booking: result.booking };
}
