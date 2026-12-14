import { describe, expect, it } from 'vitest';
import type { FakeRule } from '../src/services/fakeLlm.js';
import { IDS } from './helpers/fakeBackend.js';
import { harness, PROFILE } from './helpers/harness.js';

describe('restaurant table reservation', () => {
  it('reserves a table: restaurant looked up by name, date/time resolved, slot picked, confirmed', async () => {
    const h = harness({
      rules: [{
        when: /table/i, intent: 'BOOK_RESTAURANT_TABLE',
        entities: { restaurantName: 'Luigi', partySize: 4, dateText: 'tomorrow', timeText: '7:30 PM' },
      }],
    });
    let r = await h.say('Book a table for 4 at Luigi tomorrow at 7:30 PM');
    expect(r.ui).toMatchObject({ type: 'options', kind: 'TABLE_SLOTS', selectable: true });
    expect(h.backend.last('searchTableSlots')!.args).toMatchObject({
      domain: 'RESTAURANT', restaurantId: IDS.luigi, date: '2026-12-12', partySize: 4, after: '19:30', before: '20:30',
    });
    const first = h.options()[0]!;
    expect(first.title).toMatch(/7:30 PM/);
    r = await h.select(first.id);
    expect(r.ui?.type).toBe('confirmation');
    expect(h.backend.last('prepareTable')!.args).toMatchObject({ restaurantId: IDS.luigi, startUtc: '2026-12-12T19:30:00Z', partySize: 4 });
    r = await h.confirm(true);
    expect(r.ui).toMatchObject({ type: 'result', kind: 'RESERVATION', reference: 'RSV-2001' });
  });

  it('lists restaurants when none is named, then asks party size, date and time one by one', async () => {
    const h = harness({
      rules: [
        { when: /table/i, intent: 'BOOK_RESTAURANT_TABLE' },
        { when: /^2$/, entities: { partySize: 2 } },
        { when: /saturday/i, entities: { dateText: 'saturday' } },
        { when: /evening/i, entities: { timePreference: 'EVENING' } },
      ],
    });
    let r = await h.say('I want a table');
    expect(r.ui).toMatchObject({ type: 'options', kind: 'RESTAURANTS' });
    r = await h.select(IDS.luigi);
    expect(r.reply).toMatch(/how many people/i);
    r = await h.say('2');
    expect(r.reply).toMatch(/which date/i);
    r = await h.say('saturday');
    expect(r.reply).toMatch(/what time/i);
    r = await h.say('evening');
    expect(h.backend.last('searchTableSlots')!.args).toMatchObject({ date: '2026-12-12', timePreference: 'EVENING', partySize: 2 });
    expect(r.ui).toMatchObject({ type: 'options', kind: 'TABLE_SLOTS' });
  });

  it('explains when no table is free and asks for another time', async () => {
    const h = harness({
      rules: [{ when: /table/i, intent: 'BOOK_RESTAURANT_TABLE', entities: { restaurantName: 'Luigi', partySize: 2, dateText: 'in 5 days', timeText: '8 PM' } }],
    });
    const r = await h.say('table for 2 at Luigi in 5 days at 8 PM');
    expect(r.reply).toMatch(/no tables are free/i);
    expect(r.ui).toBeUndefined();
  });
});

describe('food orders', () => {
  const order: FakeRule = {
    when: /pizza/i, intent: 'ORDER_FOOD',
    entities: {
      restaurantName: 'Luigi',
      items: [{ name: 'margherita pizzas', quantity: 2 }, { name: 'coke', quantity: 1 }],
      fulfillment: 'Delivery', paymentMethod: 'CashOnDelivery', useDefaultAddress: true,
    },
  };

  it('orders several items; the quote and totals come from the backend, the saved address is injected by code', async () => {
    const h = harness({ rules: [order] });
    let r = await h.say('order 2 margherita pizzas and a coke from Luigi for delivery, pay cash, to my saved address');
    expect(r.ui?.type).toBe('confirmation');
    const prep = h.backend.last('prepareOrder')!.args as Record<string, unknown>;
    expect(prep).toMatchObject({
      kind: 'Food', restaurantId: IDS.luigi, fulfillment: 'Delivery', paymentMethod: 'CashOnDelivery',
      deliveryAddress: PROFILE.defaultAddress, deliveryPostalCode: PROFILE.defaultPostalCode,
      items: [{ catalogItemId: IDS.pizza, quantity: 2 }, { catalogItemId: IDS.coke, quantity: 1 }],
    });
    // 2 x 12.50 + 3.00 + 2.50 delivery = 30.50, computed by the (fake) backend, displayed by the agent
    expect(r.reply).toContain('Total: 30.50 USD');
    if (r.ui?.type !== 'confirmation') throw new Error('expected confirmation');
    expect((r.ui.details as { quote: { total: number } }).quote.total).toBe(30.5);
    expect(h.backend.last('getDeliveryOptions')!.args).toMatchObject({ postalCode: PROFILE.defaultPostalCode });

    r = await h.confirm(true);
    expect(r.ui).toMatchObject({ type: 'result', kind: 'ORDER', reference: 'ORD-2001' });
    const seen = JSON.stringify(h.fakeLlm!.calls);
    expect(seen).not.toContain('Privacy Lane');
    expect(seen).not.toContain(PROFILE.phone);
  });

  it('offers the saved address, accepts "yes", then asks only what is still missing', async () => {
    const h = harness({
      rules: [{
        when: /cokes/i, intent: 'ORDER_FOOD',
        entities: { restaurantName: 'Luigi', items: [{ name: 'coke', quantity: 3 }] },
      }],
    });
    let r = await h.say('3 cokes from Luigi');
    expect(r.reply).toMatch(/delivery or pickup/i);
    r = await h.say('delivery please');
    expect(r.reply).toMatch(/saved address/i);
    r = await h.say('yes');
    expect(r.reply).toMatch(/how would you like to pay/i);
    r = await h.say('online');
    expect(r.ui?.type).toBe('confirmation');
    expect(h.backend.last('prepareOrder')!.args).toMatchObject({ paymentMethod: 'Online', deliveryAddress: PROFILE.defaultAddress });
  });

  it('shows the menu when no items are given and reports items that are not on it', async () => {
    const h = harness({ rules: [{ when: /food/i, intent: 'ORDER_FOOD', entities: { restaurantName: 'Luigi' } }, { when: /sushi/i, entities: { items: [{ name: 'dragon sushi', quantity: 1 }] } }] });
    let r = await h.say('I want to order food from Luigi');
    expect(r.ui).toMatchObject({ type: 'options', kind: 'MENU', selectable: false });
    r = await h.say('1 dragon sushi');
    expect(r.reply).toMatch(/couldn't find "dragon sushi" on the menu/i);
    expect(h.backend.count('prepareOrder')).toBe(0);
  });

  it('does not deliver to an uncovered address and offers pickup', async () => {
    const h = harness({ rules: [order] });
    h.backend.deliveryCovered = false;
    const r = await h.say('order pizzas');
    expect(r.reply).toMatch(/do not deliver/i);
    expect(r.reply).toMatch(/pickup/i);
    expect((await h.task()).slots.fulfillment).toBeUndefined();
    expect(h.backend.count('prepareOrder')).toBe(0);
  });

  it('editing the basket before confirming re-quotes from the backend', async () => {
    const h = harness({
      rules: [
        order,
        { when: /add another coke/i, intent: 'MODIFY_FOOD_ORDER', entities: { items: [{ name: 'coke', quantity: 1 }], itemsMode: 'add' } },
      ],
    });
    await h.say('order pizzas');
    const first = h.backend.last('prepareOrder')!;
    expect(h.last.ui?.type).toBe('confirmation');
    // the user changes their mind instead of confirming
    const r = await h.say('add another coke');
    expect(r.ui?.type).toBe('confirmation');
    const second = h.backend.last('prepareOrder')!.args as { items: { catalogItemId: string; quantity: number }[] };
    expect(second).not.toBe(first.args);
    expect(second.items.find((i) => i.catalogItemId === IDS.coke)?.quantity).toBe(2);
    expect(r.reply).toContain('Total: 33.50 USD');
    expect(h.backend.count('executeAction')).toBe(0);
  });

  it('cannot modify an already placed order', async () => {
    const h = harness({ rules: [{ when: /change my order/i, intent: 'MODIFY_FOOD_ORDER' }] });
    const r = await h.say('change my order');
    expect(r.reply).toMatch(/can't change an order after it has been placed/i);
    expect(h.backend.calls).toHaveLength(0);
  });

  it('cancels an order: lists only cancellable orders, confirm, backend cancels', async () => {
    const h = harness({ rules: [{ when: /cancel/i, intent: 'CANCEL_ORDER' }] });
    let r = await h.say('cancel my order');
    expect(r.ui).toMatchObject({ type: 'options', kind: 'ORDERS' });
    expect(h.options().map((o) => o.id)).toEqual([IDS.order1]); // the DELIVERED one is not offered
    r = await h.select(IDS.order1);
    expect(r.ui?.type).toBe('confirmation');
    expect(h.backend.last('prepareCancelOrder')!.args).toEqual({ orderId: IDS.order1 });
    r = await h.confirm(true);
    expect(r.ui).toMatchObject({ type: 'result', kind: 'CANCELLATION', reference: 'ORD-1001' });
  });

  it('tracks an order by reference without asking anything else', async () => {
    const h = harness({ rules: [{ when: /where/i, intent: 'TRACK_ORDER' }] });
    const r = await h.say('where is my order ORD-1001?');
    expect(r.ui?.type).toBe('order-tracking');
    expect(r.reply).toMatch(/ORD-1001 is confirmed/i);
  });

  it('tracks via a list when no reference is given', async () => {
    const h = harness({ rules: [{ when: /track/i, intent: 'TRACK_ORDER' }] });
    let r = await h.say('track my order');
    expect(r.ui).toMatchObject({ type: 'options', kind: 'ORDERS' });
    r = await h.select(IDS.order2);
    expect(r.ui?.type).toBe('order-tracking');
  });
});

describe('product orders', () => {
  const buy: FakeRule = {
    when: /usb/i, intent: 'PRODUCT_ORDER',
    entities: { items: [{ name: 'usb cable', quantity: 5 }], fulfillment: 'Pickup', paymentMethod: 'CardOnFile' },
  };

  it('relays out-of-stock issues from the backend and lets the user adjust the quantity', async () => {
    const h = harness({ rules: [buy, { when: /make it 2/i, entities: { items: [{ name: 'usb cable', quantity: 2 }] } }] });
    let r = await h.say('buy 5 usb cables, pickup, card');
    expect(r.reply).toContain('Only 2 USB-C Cable left in stock.');
    expect(r.ui?.type).toBe('error');
    expect(h.backend.count('executeAction')).toBe(0);

    r = await h.say('make it 2');
    expect(r.ui?.type).toBe('confirmation');
    expect(h.backend.last('prepareOrder')!.args).toMatchObject({ kind: 'Product', items: [{ catalogItemId: IDS.usb, quantity: 2 }] });
    expect(r.reply).toContain('Total: 19.98 USD');
    r = await h.confirm(true);
    expect(r.ui).toMatchObject({ type: 'result', kind: 'ORDER' });
  });
});

describe('intent switching', () => {
  it('clinic -> food keeps only profile-level slots', async () => {
    const h = harness({
      rules: [
        { when: /dentist/i, intent: 'BOOK_CLINIC_APPOINTMENT', entities: { specialty: 'dentist', dateText: 'tomorrow' } },
        { when: /hungry/i, intent: 'ORDER_FOOD', entities: { restaurantName: 'Luigi' } },
      ],
    });
    await h.say('need a dentist tomorrow');
    let t = await h.task();
    expect(t.domain).toBe('CLINIC');
    expect(t.slots).toMatchObject({ specialty: 'dentist', date: '2026-12-12', patientName: 'Dana Demo' });

    await h.say("actually I'm hungry, order food from Luigi");
    t = await h.task();
    expect(t.domain).toBe('FOOD_ORDER');
    expect(t.intent).toBe('ORDER_FOOD');
    expect(t.slots.specialty).toBeUndefined();
    expect(t.slots.date).toBeUndefined();
    expect(t.slots.patientName).toBe('Dana Demo'); // profile-level slot survives
    expect(t.slots.restaurantId).toBe(IDS.luigi);
  });

  it('keeps all slots when the intent changes inside the same domain', async () => {
    const h = harness({
      rules: [
        { when: /book/i, intent: 'BOOK_CLINIC_APPOINTMENT', entities: { specialty: 'dentist', dateText: 'tomorrow' } },
        { when: /just look/i, intent: 'CHECK_DOCTOR_AVAILABILITY' },
      ],
    });
    await h.say('book a dentist tomorrow');
    await h.say('just look at doctor availability');
    const t = await h.task();
    expect(t.intent).toBe('CHECK_DOCTOR_AVAILABILITY');
    expect(t.slots).toMatchObject({ specialty: 'dentist', date: '2026-12-12' });
  });

  it('a short answer continues the current task instead of being re-classified', async () => {
    const h = harness({
      rules: [
        { when: /dentist/i, intent: 'BOOK_CLINIC_APPOINTMENT', entities: { specialty: 'dentist' } },
        { when: /tomorrow/i, intent: 'ORDER_FOOD', entities: { dateText: 'tomorrow' } }, // a misleading classifier must not be consulted
      ],
    });
    await h.say('dentist please');
    const before = h.fakeLlm!.count('classifyIntent');
    await h.say('tomorrow');
    expect(h.fakeLlm!.count('classifyIntent')).toBe(before);
    expect((await h.task()).domain).toBe('CLINIC');
  });
});
