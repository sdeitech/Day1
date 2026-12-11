import { ToolError } from '../tools/errors.js';
import { addDays, todayISO, weekdayOf } from '../tools/dates.js';

// In-memory clinic calendar with made-up providers and slots. Replace with the real calendar system.
const PROVIDERS = [
  { id: 'prov_a', name: 'Dr. Example', visitTypes: ['checkup', 'follow_up', 'new_concern', 'medication_review'] },
  { id: 'prov_b', name: 'Dr. Sample', visitTypes: ['checkup', 'follow_up'] },
];
const TIMES = [];
for (let h = 9; h < 17; h++) for (const m of ['00', '30']) TIMES.push(`${String(h).padStart(2, '0')}:${m}`);

// A stable pseudo-random number from a slot id (FNV-1a, then mixed), so the same slots are always busy.
const hash = (s) => {
  let h = 2166136261;
  for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  h ^= h >>> 15; h = Math.imul(h, 2246822507); h ^= h >>> 13; h = Math.imul(h, 3266489909); h ^= h >>> 16;
  return h >>> 0;
};
const SLOT_ID = /^(prov_[a-z]+)_(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/;
const inPart = (time, part) => !part || (part === 'morning' ? time < '12:00' : part === 'afternoon' ? time >= '12:00' && time < '17:00' : time >= '17:00');

const offers = (providerId, reasonCode) => PROVIDERS.find((p) => p.id === providerId)?.visitTypes.includes(reasonCode) ?? false;

export function createClinicStore({ now, config }) {
  const appointments = new Map();
  const holds = new Map();
  let seq = 1;

  const live = (h) => new Date(h.expiresAt) > now();
  const busyByDefault = (slotId) => hash(slotId) % 3 === 0; // some slots are always taken
  const takenBy = (slotId) =>
    [...appointments.values()].some((a) => a.status === 'booked' && a.slotId === slotId) ||
    [...holds.values()].some((h) => live(h) && h.slotId === slotId);
  const isTaken = (slotId) => busyByDefault(slotId) || takenBy(slotId);

  function getSlot(slotId) {
    const m = SLOT_ID.exec(slotId ?? '');
    if (!m) return null;
    const [, providerId, date, time] = m;
    const wd = weekdayOf(date);
    if (!PROVIDERS.some((p) => p.id === providerId) || wd < 1 || wd > 5 || !TIMES.includes(time)) return null;
    return { slotId, providerId, date, time };
  }

  return {
    providers: () => PROVIDERS.map(({ id, name, visitTypes }) => ({ id, name, visitTypes })),
    // Plain facts about the clinic, for answering questions. Read from the same constants the tools enforce.
    info: () => ({ days: 'Monday to Friday', opens: TIMES[0], closes: '17:00', slotMinutes: 30, holdMinutes: config.holdMinutes, providers: PROVIDERS.map(({ name, visitTypes }) => ({ name, visitTypes })) }),
    providerName: (id) => PROVIDERS.find((p) => p.id === id)?.name ?? 'the clinic',

    // Earliest free slots first. With `time`, the days stay in order but within a day the slots closest to that time come first.
    findSlots({ providerId, reasonCode, dateFrom, dateTo, timeOfDay, time: wanted }) {
      const today = todayISO(now(), config.timeZone);
      const out = [];
      let d = dateFrom > today ? dateFrom : addDays(today, 1);
      const last = dateTo < addDays(dateFrom, 13) ? dateTo : addDays(dateFrom, 13);
      const minutes = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
      for (; d <= last && out.length < 5; d = addDays(d, 1)) {
        if (weekdayOf(d) < 1 || weekdayOf(d) > 5) continue;
        const day = [];
        for (const p of PROVIDERS) {
          if (providerId && p.id !== providerId) continue;
          if (reasonCode && !p.visitTypes.includes(reasonCode)) continue; // each clinician sees only the visit types listed for them
          for (const time of TIMES) {
            const slotId = `${p.id}_${d}T${time}`;
            if (inPart(time, timeOfDay) && !isTaken(slotId)) day.push({ slotId, providerId: p.id, provider: p.name, date: d, time });
          }
        }
        if (wanted) day.sort((a, b) => Math.abs(minutes(a.time) - minutes(wanted)) - Math.abs(minutes(b.time) - minutes(wanted)) || a.time.localeCompare(b.time));
        else day.sort((a, b) => a.time.localeCompare(b.time) || a.provider.localeCompare(b.provider));
        out.push(...day.slice(0, 5 - out.length));
      }
      return out;
    },

    getSlot,

    // Every slot in a date range with its state for one person, so a screen can draw the whole schedule.
    // free | taken | held (held by this person, still live) | mine (booked by this person)
    calendar({ providerId, dateFrom, dateTo, patientId }) {
      const today = todayISO(now(), config.timeZone);
      const first = dateFrom > today ? dateFrom : addDays(today, 1);
      const last = dateTo < addDays(first, 13) ? dateTo : addDays(first, 13);
      const mine = new Set([...appointments.values()].filter((a) => a.status === 'booked' && a.patientId === patientId).map((a) => a.slotId));
      const held = new Set([...holds.values()].filter((h) => live(h) && h.patientId === patientId).map((h) => h.slotId));
      const days = [];
      for (let d = first; d <= last; d = addDays(d, 1)) {
        if (weekdayOf(d) < 1 || weekdayOf(d) > 5) continue;
        const slots = [];
        for (const p of PROVIDERS) {
          if (providerId && p.id !== providerId) continue;
          for (const time of TIMES) {
            const slotId = `${p.id}_${d}T${time}`;
            const status = mine.has(slotId) ? 'mine' : held.has(slotId) ? 'held' : isTaken(slotId) ? 'taken' : 'free';
            slots.push({ slotId, providerId: p.id, provider: p.name, time, status });
          }
        }
        days.push({ date: d, slots });
      }
      return days;
    },

    hold(patientId, slotId) {
      const slot = getSlot(slotId);
      if (!slot) throw new ToolError('UNKNOWN_SLOT', 'That slot does not exist. Find slots again.');
      for (const [id, h] of holds) if (h.patientId === patientId) holds.delete(id); // one hold per patient
      if (isTaken(slotId)) throw new ToolError('SLOT_TAKEN', 'That slot was just taken. Find slots again and offer another.');
      const h = { holdId: `hold_${seq++}`, slotId, patientId, expiresAt: new Date(now().getTime() + config.holdMinutes * 60_000).toISOString() };
      holds.set(h.holdId, h);
      return { ...h, ...slot };
    },

    getHold(holdId, patientId) {
      const h = holds.get(holdId);
      if (!h || h.patientId !== patientId || !live(h)) return null;
      return { ...h, ...getSlot(h.slotId) };
    },

    // Idempotent: the same hold always gives back the same appointment, so a retry cannot book twice.
    book({ holdId, patientId, reasonCode }) {
      const existing = [...appointments.values()].find((a) => a.holdId === holdId && a.patientId === patientId);
      if (existing) return existing;
      const h = this.getHold(holdId, patientId);
      if (!h) throw new ToolError('HOLD_EXPIRED', 'The hold has expired or does not exist. Hold a slot again.');
      const slot = getSlot(h.slotId);
      if (!offers(slot.providerId, reasonCode)) throw new ToolError('NOT_OFFERED', 'That clinician does not see patients for that kind of visit. Find slots again.');
      const appt = { id: `appt_${seq++}`, holdId, patientId, slotId: h.slotId, providerId: slot.providerId, date: slot.date, time: slot.time, reasonCode, status: 'booked' };
      appointments.set(appt.id, appt);
      holds.delete(holdId);
      return appt;
    },

    // "Not yours" and "does not exist" answer the same, so ids cannot be probed.
    own(id, patientId) {
      const a = appointments.get(id);
      return a && a.patientId === patientId && a.status === 'booked' ? a : null;
    },
    ownAnyStatus: (id, patientId) => (appointments.get(id)?.patientId === patientId ? appointments.get(id) : null),
    listFor: (patientId) => [...appointments.values()].filter((a) => a.patientId === patientId && a.status === 'booked'),

    cancel(id, patientId) {
      const a = this.own(id, patientId);
      if (!a) throw new ToolError('NOT_FOUND', 'No such appointment on this account.');
      a.status = 'cancelled';
      return a;
    },

    reschedule(id, patientId, newSlotId) {
      const a = this.own(id, patientId);
      if (!a) throw new ToolError('NOT_FOUND', 'No such appointment on this account.');
      const slot = getSlot(newSlotId);
      if (!slot) throw new ToolError('UNKNOWN_SLOT', 'That slot does not exist. Find slots again.');
      if (isTaken(newSlotId)) throw new ToolError('SLOT_TAKEN', 'That slot was just taken. Find slots again and offer another.');
      if (!offers(slot.providerId, a.reasonCode)) throw new ToolError('NOT_OFFERED', 'That clinician does not see patients for that kind of visit. Find slots again.');
      Object.assign(a, { slotId: newSlotId, providerId: slot.providerId, date: slot.date, time: slot.time });
      return a;
    },
  };
}
