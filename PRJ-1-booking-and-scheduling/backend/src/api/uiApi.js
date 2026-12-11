import { Router } from 'express';
import { z } from 'zod';
import { registry } from '../tools/registry.js';
import { hasIdentity } from '../agent/gate.js';
import { ToolError } from '../tools/errors.js';
import { ISO_DATE } from '../tools/shared.js';

// The REST API behind the booking screens. It is a second front door onto the SAME rules the agent uses:
// writes run through the same tool functions (same input checks, same ownership checks, same spend limit),
// and reads use the same stores. The button a person presses is their yes, so no separate confirmation step.

export class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const NOT_FOUND = new Set(['NOT_FOUND', 'UNKNOWN_SLOT', 'UNKNOWN_PRODUCT']);
const GONE = new Set(['HOLD_EXPIRED', 'QUOTE_EXPIRED']);
const fromToolError = (e) => new ApiError(NOT_FOUND.has(e.code) ? 404 : GONE.has(e.code) ? 410 : 409, e.code, e.publicMessage);

const Query = {
  calendar: z.object({
    dateFrom: z.string().regex(ISO_DATE),
    dateTo: z.string().regex(ISO_DATE),
    providerId: z.string().max(40).optional(),
  }).strict(),
  stock: z.object({ productId: z.string().max(40), date: z.string().regex(ISO_DATE) }).strict(),
  slots: z.object({ postcode: z.string().regex(/^\d{5}$/), date: z.string().regex(ISO_DATE) }).strict(),
};

export function createUiApi({ stores, audit, config, now }) {
  const r = Router();

  const parse = (schema, input) => {
    const out = schema.safeParse(input ?? {});
    if (!out.success) throw new ApiError(400, 'bad_request', 'Some details are missing or not valid.');
    return out.data;
  };
  const need = (req, requires) => {
    if (!hasIdentity(requires, req.identity)) throw new ApiError(401, 'signin', 'Please sign in first.');
    return req.identity;
  };
  const who = (identity) => identity.patientId ?? identity.customerId;

  // Run one tool as the signed-in person: validate, check identity, run the tool's own checks, run it, verify, log.
  async function run(req, name, input) {
    const tool = registry.get(name);
    const data = parse(tool.schema, input);
    const identity = need(req, tool.requires);
    const ctx = { stores, identity, config, now, audit, session: null, task: null };
    const sessionId = `ui:${who(identity)}`;
    const refusal = tool.extraCheck?.(data, ctx);
    if (refusal) {
      audit.write({ sessionId, event: 'call', source: 'ui', tool: name, decision: 'deny', reason: refusal.reason, input: data });
      if (refusal.handoff) throw new ApiError(422, 'needs_staff', refusal.reason);
      throw new ApiError(/^No such/.test(refusal.reason) ? 404 : 409, 'refused', refusal.reason);
    }
    audit.write({ sessionId, event: 'call', source: 'ui', tool: name, decision: 'allow', input: data });
    try {
      const out = await tool.handler(data, ctx);
      if (tool.verify && !tool.verify(out)) throw new ApiError(500, 'verify_failed', 'That did not go through. Please try again.');
      audit.write({ sessionId, event: 'result', source: 'ui', tool: name, ok: true });
      return out;
    } catch (e) {
      audit.write({ sessionId, event: 'result', source: 'ui', tool: name, ok: false, reason: e instanceof ToolError ? e.code : e?.code ?? 'TOOL_FAILED' });
      if (e instanceof ToolError) throw fromToolError(e);
      throw e;
    }
  }

  // Like the agent, a finished booking or order sends the fixed confirmation message.
  const confirmation = (req, templateId, refId) => run(req, 'send_confirmation', { templateId, refId }).then(() => true, () => false);

  /* ---------- who is asking ---------- */

  r.get('/me', (req, res) => res.json({ signedIn: Boolean(req.identity), patient: Boolean(req.identity?.patientId), customer: Boolean(req.identity?.customerId) }));

  r.get('/inbox', (req, res) => {
    const id = need(req, 'either');
    res.json({ messages: stores.outbox.filter((m) => m.to === who(id)).map(({ templateId, refId, at }) => ({ templateId, refId, at })) });
  });

  /* ---------- clinic ---------- */

  r.get('/clinic/providers', (_req, res) => res.json({ providers: stores.clinic.providers() }));

  r.get('/clinic/calendar', (req, res) => {
    const q = parse(Query.calendar, req.query);
    res.json({ days: stores.clinic.calendar({ ...q, patientId: req.identity?.patientId }) });
  });

  r.post('/clinic/holds', async (req, res) => {
    const h = await run(req, 'clinic_hold_slot', req.body);
    res.status(201).json({ holdId: h.holdId, slotId: h.slotId, expiresAt: h.expiresAt, date: h.date, time: h.time, provider: stores.clinic.providerName(h.providerId) });
  });

  r.post('/clinic/appointments', async (req, res) => {
    const out = await run(req, 'clinic_book_appointment', req.body);
    res.status(201).json({ ...out, confirmationSent: await confirmation(req, 'appointment_booked', out.appointmentId) });
  });

  r.get('/clinic/appointments', (req, res) => {
    const id = need(req, 'patient');
    res.json({
      appointments: stores.clinic.listFor(id.patientId).map((a) => ({ id: a.id, date: a.date, time: a.time, provider: stores.clinic.providerName(a.providerId), providerId: a.providerId, reason: a.reasonCode })),
    });
  });

  r.delete('/clinic/appointments/:id', async (req, res) => {
    const out = await run(req, 'clinic_cancel_appointment', { appointmentId: req.params.id });
    res.json({ ...out, confirmationSent: await confirmation(req, 'appointment_cancelled', out.appointmentId) });
  });

  r.post('/clinic/appointments/:id/reschedule', async (req, res) => {
    const out = await run(req, 'clinic_reschedule_appointment', { appointmentId: req.params.id, ...req.body });
    res.json({ ...out, confirmationSent: await confirmation(req, 'appointment_booked', out.appointmentId) });
  });

  /* ---------- flower shop ---------- */

  r.get('/shop/products', (_req, res) => res.json({ products: stores.flowers.catalog() }));

  r.get('/shop/stock', (req, res) => {
    const q = parse(Query.stock, req.query);
    try { res.json(stores.flowers.stock(q.productId, q.date)); } catch (e) { throw e instanceof ToolError ? fromToolError(e) : e; }
  });

  r.get('/shop/delivery-slots', (req, res) => {
    const q = parse(Query.slots, req.query);
    try { res.json({ slots: stores.flowers.deliverySlots(q.postcode, q.date) }); } catch (e) { throw e instanceof ToolError ? fromToolError(e) : e; }
  });

  r.post('/shop/quotes', async (req, res) => res.status(201).json(await run(req, 'flowers_quote', req.body)));
  r.post('/shop/payments', async (req, res) => res.status(201).json(await run(req, 'create_payment_link', req.body)));

  r.post('/shop/orders', async (req, res) => {
    const out = await run(req, 'flowers_place_order', req.body);
    res.status(201).json({ ...out, confirmationSent: await confirmation(req, 'order_placed', out.orderId) });
  });

  r.get('/shop/orders', (req, res) => {
    const id = need(req, 'customer');
    res.json({
      orders: stores.flowers.listFor(id.customerId).map((o) => ({
        id: o.orderId, productId: o.productId, item: o.productName, quantity: o.quantity, date: o.date, window: o.window, totalCents: o.totalCents, canCancel: stores.flowers.cancellable(o),
      })),
    });
  });

  r.delete('/shop/orders/:id', async (req, res) => {
    const out = await run(req, 'flowers_cancel_order', { orderId: req.params.id });
    res.json({ ...out, confirmationSent: await confirmation(req, 'order_cancelled', out.orderId) });
  });

  r.use('/', (_req, _res, next) => next(new ApiError(404, 'not_found', 'No such route.')));
  r.use((err, _req, res, next) => {
    if (err instanceof ApiError) return res.status(err.status).json({ error: err.code, message: err.message });
    return next(err);
  });
  return r;
}
