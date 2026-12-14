import type { OrderRequest } from '../services/backendTypes.js';
import type { Slots, Task } from '../state/schema.js';
import type { DomainContext, Issue, Question } from './types.js';

/** Fulfilment/address/payment fields shared by food and product orders. */
export function fulfilmentFields(slots: Slots): string[] {
  const missing: string[] = [];
  if (!slots.fulfillment) missing.push('fulfillment');
  if (slots.fulfillment === 'Delivery') {
    if (!slots.deliveryAddress) missing.push('deliveryAddress');
    if (!slots.postalCode) missing.push('postalCode');
  }
  if (!slots.paymentMethod) missing.push('paymentMethod');
  return missing;
}

export function fulfilmentQuestion(field: string, task: Task, ctx: DomainContext): Question | undefined {
  const s = task.slots;
  switch (field) {
    case 'fulfillment':
      return { text: 'Would you like delivery or pickup?' };
    case 'deliveryAddress':
      if (ctx.profile.defaultAddress && s.useDefaultAddress !== false) {
        return { text: `Should I deliver to your saved address (${ctx.profile.defaultAddress})? Reply "yes", or type a different delivery address.` };
      }
      return { text: 'What delivery address should I use?' };
    case 'postalCode':
      return { text: 'What is the postal code for the delivery address?' };
    case 'paymentMethod':
      return { text: 'How would you like to pay: cash on delivery/pickup, card on file, or online?' };
    default:
      return undefined;
  }
}

/** Applies the saved profile address when the user asked for it. Deterministic; the LLM never sees the address. */
export function applyAddressDefaults(slots: Slots, ctx: DomainContext): void {
  if (slots.useDefaultAddress === true && ctx.profile.defaultAddress) {
    if (!slots.deliveryAddress) slots.deliveryAddress = ctx.profile.defaultAddress;
    if (!slots.postalCode && ctx.profile.defaultPostalCode) slots.postalCode = ctx.profile.defaultPostalCode;
  }
}

/** Checks the restaurant can deliver to the postal code once per (restaurant, postal code). */
export async function checkDelivery(slots: Slots, ctx: DomainContext): Promise<Issue[]> {
  if (slots.fulfillment !== 'Delivery' || !slots.restaurantId || !slots.postalCode) return [];
  const key = `${slots.restaurantId}|${slots.postalCode}`;
  if (slots.deliveryCheckedKey === key) return [];
  const opts = await ctx.tools.getDeliveryOptions.run({ restaurantId: slots.restaurantId, postalCode: slots.postalCode });
  slots.deliveryCheckedKey = key;
  if (!opts.deliveryAvailable || opts.addressCovered === false) {
    delete slots.fulfillment;
    delete slots.deliveryAddress;
    delete slots.postalCode;
    delete slots.deliveryCheckedKey;
    delete slots.useDefaultAddress;
    return [{
      field: 'fulfillment',
      message: `${opts.note ?? 'This restaurant does not deliver to that address.'} Would you like pickup instead, or a different address?`,
    }];
  }
  return [];
}

export function buildOrderRequest(task: Task, kind: 'Food' | 'Product', ctx: DomainContext): OrderRequest {
  const s = task.slots;
  const req: OrderRequest = {
    kind,
    items: (s.items ?? []).map((i) => ({
      catalogItemId: i.catalogItemId!,
      quantity: i.quantity,
      ...(i.optionIds?.length ? { optionIds: i.optionIds } : {}),
    })),
    fulfillment: s.fulfillment!,
    paymentMethod: s.paymentMethod!,
  };
  if (kind === 'Food') req.restaurantId = s.restaurantId;
  if (s.fulfillment === 'Delivery') {
    req.deliveryAddress = s.deliveryAddress;
    req.deliveryPostalCode = s.postalCode ?? ctx.profile.defaultPostalCode;
  }
  if (s.specialInstructions) req.specialInstructions = s.specialInstructions;
  return req;
}
