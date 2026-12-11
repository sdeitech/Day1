import type { Db } from "../config/database.js";
import { env } from "../config/env.js";
import { logger } from "../config/logger.js";
import type { PendingAction, PendingActionType, Prisma } from "../generated/prisma/client.js";
import { AppError } from "../utils/errors.js";
import { maskPhone } from "../utils/phone.js";
import { addMinutes, formatDate, parseDate } from "../utils/time.js";
import {
  AppointmentLookupSchema,
  BookAppointmentSchema,
  CancelAppointmentSchema,
  RescheduleAppointmentSchema,
} from "../validation/clinic.schemas.js";
import type { BookAppointmentInput, CancelAppointmentInput, RescheduleAppointmentInput } from "../validation/clinic.schemas.js";
import { OrderLookupSchema, PlaceOrderSchema } from "../validation/florist.schemas.js";
import type { OrderLookupInput, PlaceOrderInput } from "../validation/florist.schemas.js";
import type { AppointmentDto, ClinicService } from "./clinic.service.js";
import { DELIVERY_WINDOWS } from "./florist.service.js";
import type { FloristService, OrderDto } from "./florist.service.js";

/** Display-ready summary shown to the user before they confirm. */
export interface ActionSummary {
  business: "CLINIC" | "FLORIST";
  title: string;
  lines: Array<{ label: string; value: string }>;
  items?: Array<{ name: string; quantity: number; unitPrice: string; lineTotal: string }>;
  totals?: Array<{ label: string; value: string }>;
  notice?: string;
}

/** Display-ready confirmation produced from the database record after execution. */
export interface ActionConfirmation {
  business: "CLINIC" | "FLORIST";
  type: PendingActionType;
  title: string;
  reference: string;
  status: string;
  lines: Array<{ label: string; value: string }>;
  isDemo: boolean;
  record: AppointmentDto | OrderDto;
}

export interface PendingActionDto {
  id: string;
  type: PendingActionType;
  status: string;
  summary: ActionSummary;
  expiresAt: string;
  createdAt: string;
  result: ActionConfirmation | null;
  error: string | null;
}

const DEMO_NOTICE = "DEMO MODE: this uses mock data in a local database. No real appointment or delivery will take place.";

export class PendingActionService {
  constructor(
    private readonly db: Db,
    private readonly clinic: ClinicService,
    private readonly florist: FloristService,
  ) {}

  // -------------------------------------------------------------------------
  // Preparation: validate against live data, build a summary, store as PENDING.
  // Nothing business-changing happens here.
  // -------------------------------------------------------------------------

  async prepareAppointment(conversationId: string, input: BookAppointmentInput): Promise<PendingActionDto> {
    const data = BookAppointmentSchema.parse(input);
    const { doctor, slot } = await this.clinic.previewBooking(data);
    const lines = [
      { label: "Doctor", value: `${doctor.fullName} (${doctor.specialization})` },
      { label: "When", value: slot.label },
      { label: "Patient", value: data.patient.fullName },
      { label: "Phone", value: maskPhone(data.patient.phone) },
      ...(data.patient.email ? [{ label: "Email", value: data.patient.email }] : []),
      ...(data.patient.dateOfBirth ? [{ label: "Date of birth", value: data.patient.dateOfBirth }] : []),
      ...(data.reason ? [{ label: "Reason", value: data.reason }] : []),
    ];
    return this.create(conversationId, "BOOK_APPOINTMENT", data, {
      business: "CLINIC",
      title: "New appointment at CareWell Clinic",
      lines,
      totals: [{ label: "Consultation fee (pay at clinic)", value: doctor.consultationFee }],
      ...(env.DEMO_MODE ? { notice: DEMO_NOTICE } : {}),
    });
  }

  async prepareReschedule(conversationId: string, input: RescheduleAppointmentInput): Promise<PendingActionDto> {
    const data = RescheduleAppointmentSchema.parse(input);
    const { appointment, slot } = await this.clinic.previewReschedule(data);
    return this.create(conversationId, "RESCHEDULE_APPOINTMENT", data, {
      business: "CLINIC",
      title: `Reschedule appointment ${appointment.referenceCode}`,
      lines: [
        { label: "Doctor", value: `${appointment.doctor.fullName} (${appointment.doctor.specialization})` },
        { label: "Current time", value: appointment.when },
        { label: "New time", value: slot.label },
        { label: "Patient", value: appointment.patient.fullName },
      ],
      ...(env.DEMO_MODE ? { notice: DEMO_NOTICE } : {}),
    });
  }

  async prepareAppointmentCancellation(conversationId: string, input: CancelAppointmentInput): Promise<PendingActionDto> {
    const data = CancelAppointmentSchema.parse(input);
    const appointment = await this.clinic.previewCancel(AppointmentLookupSchema.parse(data));
    return this.create(conversationId, "CANCEL_APPOINTMENT", data, {
      business: "CLINIC",
      title: `Cancel appointment ${appointment.referenceCode}`,
      lines: [
        { label: "Doctor", value: `${appointment.doctor.fullName} (${appointment.doctor.specialization})` },
        { label: "When", value: appointment.when },
        { label: "Patient", value: appointment.patient.fullName },
        ...(data.reason ? [{ label: "Reason", value: data.reason }] : []),
      ],
    });
  }

  async prepareOrder(conversationId: string, input: PlaceOrderInput): Promise<PendingActionDto> {
    const data = PlaceOrderSchema.parse(input);
    const quote = await this.florist.previewOrder(data);
    return this.create(conversationId, "PLACE_FLORIST_ORDER", data, {
      business: "FLORIST",
      title: "New Bloom Florist order",
      items: quote.lines.map((l) => ({ name: l.name, quantity: l.quantity, unitPrice: l.unitPrice, lineTotal: l.lineTotal })),
      lines: [
        { label: "Deliver to", value: data.recipient.name },
        {
          label: "Address",
          value: [data.address.line1, data.address.line2, data.address.city, data.address.postalCode].filter(Boolean).join(", "),
        },
        { label: "Delivery", value: `${formatDate(parseDate(data.deliveryDate))}, ${DELIVERY_WINDOWS[data.deliveryWindow].label}` },
        ...(data.giftMessage ? [{ label: "Gift message", value: data.giftMessage }] : []),
        { label: "Ordered by", value: `${data.customer.fullName} (${maskPhone(data.customer.phone)})` },
      ],
      totals: [
        { label: "Subtotal", value: quote.subtotal },
        { label: "Delivery fee", value: quote.deliveryFee },
        { label: "Total", value: quote.total },
      ],
      ...(env.DEMO_MODE ? { notice: DEMO_NOTICE } : {}),
    });
  }

  async prepareOrderCancellation(conversationId: string, input: OrderLookupInput): Promise<PendingActionDto> {
    const data = OrderLookupSchema.parse(input);
    const order = await this.florist.previewCancel(data);
    return this.create(conversationId, "CANCEL_FLORIST_ORDER", data, {
      business: "FLORIST",
      title: `Cancel order ${order.orderNumber}`,
      items: order.items,
      lines: [
        { label: "Delivery", value: `${order.deliveryDateLabel}, ${order.deliveryWindowLabel}` },
        { label: "Recipient", value: order.recipient.name },
      ],
      totals: [{ label: "Order total", value: order.total }],
    });
  }

  private async create(conversationId: string, type: PendingActionType, payload: object, summary: ActionSummary): Promise<PendingActionDto> {
    const action = await this.db.$transaction(async (tx) => {
      // Only one action awaits confirmation per conversation; older ones are superseded.
      await tx.pendingAction.updateMany({ where: { conversationId, status: "PENDING" }, data: { status: "DISCARDED" } });
      return tx.pendingAction.create({
        data: {
          conversationId,
          type,
          payload: payload as Prisma.InputJsonValue,
          summary: summary as unknown as Prisma.InputJsonValue,
          expiresAt: addMinutes(new Date(), env.PENDING_ACTION_TTL_MINUTES),
        },
      });
    });
    return toPendingActionDto(action);
  }

  // -------------------------------------------------------------------------
  // Confirmation / discard
  // -------------------------------------------------------------------------

  async getActive(conversationId: string): Promise<PendingActionDto | null> {
    const action = await this.db.pendingAction.findFirst({ where: { conversationId, status: "PENDING" }, orderBy: { createdAt: "desc" } });
    if (!action) return null;
    if (action.expiresAt <= new Date()) {
      await this.db.pendingAction.updateMany({ where: { id: action.id, status: "PENDING" }, data: { status: "EXPIRED" } });
      return null;
    }
    return toPendingActionDto(action);
  }

  async get(conversationId: string, actionId: string): Promise<PendingActionDto> {
    const action = await this.db.pendingAction.findFirst({ where: { id: actionId, conversationId } });
    if (!action) throw new AppError("NOT_FOUND", "Pending action not found", 404);
    return toPendingActionDto(action);
  }

  /**
   * Executes a pending action exactly once. A conditional status flip
   * (PENDING -> PROCESSING) guarantees that concurrent confirmations cannot
   * both run; the action id doubles as the booking idempotency key.
   */
  async confirm(conversationId: string, actionId: string): Promise<{ action: PendingActionDto; confirmation: ActionConfirmation; alreadyConfirmed: boolean }> {
    const action = await this.db.pendingAction.findFirst({ where: { id: actionId, conversationId } });
    if (!action) throw new AppError("NOT_FOUND", "Pending action not found", 404);

    if (action.status === "CONFIRMED" && action.result) {
      return { action: toPendingActionDto(action), confirmation: action.result as unknown as ActionConfirmation, alreadyConfirmed: true };
    }
    if (action.status === "PROCESSING") throw new AppError("INVALID_STATE", "This request is already being processed.", 409);
    if (action.status !== "PENDING") {
      throw new AppError("INVALID_STATE", `This request was ${action.status.toLowerCase()} and cannot be confirmed. Please start again.`, 409);
    }
    if (action.expiresAt <= new Date()) {
      await this.db.pendingAction.updateMany({ where: { id: action.id, status: "PENDING" }, data: { status: "EXPIRED" } });
      throw new AppError("ACTION_EXPIRED", "This summary expired before it was confirmed. Please ask me to prepare it again so availability is rechecked.", 410);
    }

    const claim = await this.db.pendingAction.updateMany({ where: { id: action.id, status: "PENDING" }, data: { status: "PROCESSING" } });
    if (claim.count !== 1) throw new AppError("INVALID_STATE", "This request is already being processed.", 409);

    try {
      const confirmation = await this.execute(action);
      const saved = await this.db.pendingAction.update({
        where: { id: action.id },
        data: { status: "CONFIRMED", confirmedAt: new Date(), result: confirmation as unknown as Prisma.InputJsonValue },
      });
      logger.info({ actionId: action.id, type: action.type, reference: confirmation.reference }, "pending action confirmed");
      return { action: toPendingActionDto(saved), confirmation, alreadyConfirmed: false };
    } catch (error) {
      const message = error instanceof AppError ? error.message : "Unexpected error while completing the request.";
      await this.db.pendingAction.update({ where: { id: action.id }, data: { status: "FAILED", error: message } });
      logger.warn({ actionId: action.id, type: action.type, code: error instanceof AppError ? error.code : "INTERNAL_ERROR" }, "pending action failed");
      throw error;
    }
  }

  async discard(conversationId: string, actionId?: string): Promise<PendingActionDto | null> {
    const action = actionId
      ? await this.db.pendingAction.findFirst({ where: { id: actionId, conversationId } })
      : await this.db.pendingAction.findFirst({ where: { conversationId, status: "PENDING" }, orderBy: { createdAt: "desc" } });
    if (!action) return null;
    if (action.status !== "PENDING") throw new AppError("INVALID_STATE", `This request is already ${action.status.toLowerCase()}.`, 409);
    const updated = await this.db.pendingAction.update({ where: { id: action.id }, data: { status: "DISCARDED" } });
    return toPendingActionDto(updated);
  }

  private async execute(action: PendingAction): Promise<ActionConfirmation> {
    const idempotencyKey = `pending-action:${action.id}`;
    switch (action.type) {
      case "BOOK_APPOINTMENT": {
        const input = BookAppointmentSchema.parse(action.payload);
        const { appointment } = await this.clinic.bookAppointment({ ...input, idempotencyKey });
        return appointmentConfirmation(action.type, "Appointment booked", appointment);
      }
      case "RESCHEDULE_APPOINTMENT": {
        const appointment = await this.clinic.rescheduleAppointment(RescheduleAppointmentSchema.parse(action.payload));
        return appointmentConfirmation(action.type, "Appointment rescheduled", appointment);
      }
      case "CANCEL_APPOINTMENT": {
        const appointment = await this.clinic.cancelAppointment(CancelAppointmentSchema.parse(action.payload));
        return appointmentConfirmation(action.type, "Appointment cancelled", appointment);
      }
      case "PLACE_FLORIST_ORDER": {
        const input = PlaceOrderSchema.parse(action.payload);
        const { order } = await this.florist.placeOrder({ ...input, idempotencyKey });
        return orderConfirmation(action.type, "Order placed", order);
      }
      case "CANCEL_FLORIST_ORDER": {
        const order = await this.florist.cancelOrder(OrderLookupSchema.parse(action.payload));
        return orderConfirmation(action.type, "Order cancelled", order);
      }
    }
  }
}

function appointmentConfirmation(type: PendingActionType, title: string, a: AppointmentDto): ActionConfirmation {
  return {
    business: "CLINIC",
    type,
    title,
    reference: a.referenceCode,
    status: a.status,
    isDemo: a.isDemo,
    record: a,
    lines: [
      { label: "Reference", value: a.referenceCode },
      { label: "Doctor", value: `${a.doctor.fullName} (${a.doctor.specialization})` },
      { label: "When", value: a.when },
      { label: "Patient", value: a.patient.fullName },
      { label: "Status", value: a.status },
    ],
  };
}

function orderConfirmation(type: PendingActionType, title: string, o: OrderDto): ActionConfirmation {
  return {
    business: "FLORIST",
    type,
    title,
    reference: o.orderNumber,
    status: o.status,
    isDemo: o.isDemo,
    record: o,
    lines: [
      { label: "Order number", value: o.orderNumber },
      { label: "Items", value: o.items.map((i) => `${i.quantity} x ${i.name}`).join(", ") },
      { label: "Total", value: o.total },
      { label: "Delivery", value: `${o.deliveryDateLabel}, ${o.deliveryWindowLabel}` },
      { label: "Recipient", value: o.recipient.name },
      { label: "Status", value: o.status },
    ],
  };
}

export function toPendingActionDto(a: PendingAction): PendingActionDto {
  return {
    id: a.id,
    type: a.type,
    status: a.status,
    summary: a.summary as unknown as ActionSummary,
    expiresAt: a.expiresAt.toISOString(),
    createdAt: a.createdAt.toISOString(),
    result: (a.result as unknown as ActionConfirmation | null) ?? null,
    error: a.error,
  };
}
