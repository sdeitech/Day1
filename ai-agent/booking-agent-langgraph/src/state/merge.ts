import { mergeItems } from '../domains/common.js';
import {
  PROFILE_SLOT_KEYS, SEARCH_SLOT_KEYS, SELECTION_SLOT_KEYS, cleanEntities, emptyTask,
  type Domain, type Entities, type Intent, type Slots, type Task,
} from './schema.js';

function stable(v: unknown): string {
  return JSON.stringify(v, (_k, val: unknown) =>
    val && typeof val === 'object' && !Array.isArray(val)
      ? Object.fromEntries(Object.entries(val as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)))
      : val,
  );
}

function eq(a: unknown, b: unknown): boolean {
  return stable(a) === stable(b);
}

/** Keeps only person-level slots (used when the domain changes). */
export function profileSlotsOnly(slots: Slots): Slots {
  const out: Slots = {};
  for (const k of PROFILE_SLOT_KEYS) {
    if (slots[k] !== undefined) (out as Record<string, unknown>)[k] = slots[k];
  }
  return out;
}

/**
 * Intent switching rules:
 *  - domain changes  -> fresh task keeping only profile-level slots
 *  - same domain, different intent -> keep slots, drop options/selection/pending action
 *  - same intent -> unchanged
 */
export function switchIntent(task: Task, intent: Intent, domain: Domain): Task {
  if (task.domain && task.domain !== domain) {
    return { ...emptyTask(), intent, domain, slots: profileSlotsOnly(task.slots), stage: 'collecting' };
  }
  if (task.intent === intent) return task.domain ? task : { ...task, domain };
  return {
    ...task,
    intent,
    domain,
    options: [],
    optionsField: null,
    optionsKind: null,
    pendingActionId: null,
    pendingKind: null,
    selected: null,
    awaiting: null,
    suggestedDate: null,
    stage: 'collecting',
    slots: { ...task.slots, ...clearSelection(task.slots) },
  };
}

function clearSelection(slots: Slots): Slots {
  const copy: Slots = { ...slots };
  for (const k of SELECTION_SLOT_KEYS) delete copy[k];
  return copy;
}

/** Writes entities into slots. Newer values overwrite older ones (user corrections). Raw phrases stay raw until normalised. */
export function mergeEntities(slots: Slots, entities: Entities): Slots {
  const e = cleanEntities(entities);
  const s: Slots = { ...slots };
  if (e.specialty !== undefined && e.specialty.toLowerCase() !== s.specialty?.toLowerCase()) {
    s.specialty = e.specialty;
    delete s.doctorId;
    delete s.doctorName;
  }
  if (e.doctorName !== undefined && e.doctorName !== s.doctorName) {
    s.doctorName = e.doctorName;
    delete s.doctorId;
  }
  const dateText = e.dateText ?? e.date;
  if (dateText !== undefined) {
    s.dateText = dateText;
    delete s.date;
  }
  const hasTime = e.timeText !== undefined || e.after !== undefined || e.before !== undefined || e.timePreference !== undefined || e.noTimePreference === true;
  if (hasTime) {
    delete s.after;
    delete s.before;
    delete s.timePreference;
    delete s.timeText;
  }
  if (e.timeText !== undefined) s.timeText = e.timeText;
  if (e.after !== undefined) s.after = e.after;
  if (e.before !== undefined) s.before = e.before;
  if (e.timePreference !== undefined) s.timePreference = e.timePreference;
  if (e.noTimePreference === true && !s.after && !s.before && !s.timePreference && !s.timeText) s.timePreference = 'ANY';
  if (e.partySize !== undefined) s.partySize = e.partySize;
  if (e.restaurantName !== undefined && e.restaurantName.toLowerCase() !== s.restaurantName?.toLowerCase()) {
    s.restaurantName = e.restaurantName;
    delete s.restaurantId;
  }
  if (e.items !== undefined) {
    s.items = mergeItems(s.items, e.items, e.itemsMode ?? 'replace');
  }
  if (e.productQuery !== undefined) s.productQuery = e.productQuery;
  if (e.fulfillment !== undefined) s.fulfillment = e.fulfillment;
  if (e.deliveryAddress !== undefined) {
    s.deliveryAddress = e.deliveryAddress;
    delete s.deliveryCheckedKey;
  }
  if (e.postalCode !== undefined) {
    s.postalCode = e.postalCode;
    delete s.deliveryCheckedKey;
  }
  if (e.useDefaultAddress !== undefined) s.useDefaultAddress = e.useDefaultAddress;
  if (e.paymentMethod !== undefined) s.paymentMethod = e.paymentMethod;
  if (e.specialInstructions !== undefined) s.specialInstructions = e.specialInstructions;
  if (e.patientName !== undefined) s.patientName = e.patientName;
  if (e.contactPhone !== undefined) s.contactPhone = e.contactPhone;
  if (e.orderReference !== undefined) {
    s.orderReference = e.orderReference;
    delete s.orderId;
  }
  return s;
}

/**
 * Compares slots before/after a user turn. A change to anything that affects availability invalidates the
 * options shown, the selection derived from them and any pending action; any other change only invalidates
 * the pending action (the order/booking summary the user was about to confirm is no longer accurate).
 */
export function reconcileTask(before: Task, nextSlots: Slots): Task {
  const searchChanged = SEARCH_SLOT_KEYS.some((k) => !eq(before.slots[k], nextSlots[k]));
  const anyChanged = !eq(before.slots, nextSlots);
  if (!anyChanged) return { ...before, slots: nextSlots };
  if (searchChanged) {
    const slots: Slots = { ...nextSlots };
    for (const k of SELECTION_SLOT_KEYS) delete slots[k];
    const restaurantChanged = before.slots.restaurantId !== nextSlots.restaurantId;
    return {
      ...before,
      slots,
      options: [],
      optionsField: null,
      optionsKind: null,
      catalog: restaurantChanged ? [] : before.catalog,
      pendingActionId: null,
      pendingKind: null,
      selected: null,
      suggestedDate: null,
      stage: 'collecting',
    };
  }
  return { ...before, slots: nextSlots, pendingActionId: null, pendingKind: null };
}
