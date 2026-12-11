import type { Db, DbOrTx } from "../config/database.js";
import { env } from "../config/env.js";
import type { Flower, Prisma } from "../generated/prisma/client.js";
import { AppError, isCheckViolation, isUniqueViolation } from "../utils/errors.js";
import { newOrderNumber } from "../utils/codes.js";
import { formatMoney } from "../utils/money.js";
import { maskEmail, maskPhone, normalizePhone } from "../utils/phone.js";
import { addDays, businessNow, formatDate, minutesSinceMidnight, parseDate, startOfDay, toDateString } from "../utils/time.js";
import type { DeliveryWindowValue, OrderItemInput, OrderLookupInput, PlaceOrderInput } from "../validation/florist.schemas.js";

/** Delivery windows in business-local minutes since midnight. */
export const DELIVERY_WINDOWS: Record<DeliveryWindowValue, { start: number; end: number; label: string }> = {
  MORNING: { start: 9 * 60, end: 12 * 60, label: "Morning (9:00 AM - 12:00 PM)" },
  AFTERNOON: { start: 12 * 60, end: 16 * 60, label: "Afternoon (12:00 PM - 4:00 PM)" },
  EVENING: { start: 16 * 60, end: 19 * 60, label: "Evening (4:00 PM - 7:00 PM)" },
};
/** Orders for a same-day window must be placed this long before the window opens. */
const SAME_DAY_LEAD_MINUTES = 120;
const MAX_DELIVERY_DAYS_AHEAD = 30;
const CANCELLABLE_STATUSES = ["CONFIRMED", "PREPARING"] as const;

export interface FlowerDto {
  id: string;
  sku: string;
  name: string;
  description: string | null;
  category: string;
  color: string | null;
  unitPrice: string;
  unitPriceCents: number;
  inStock: number;
  available: boolean;
  isDemo: boolean;
}

export interface QuoteLine {
  flowerId: string;
  sku: string;
  name: string;
  quantity: number;
  unitPriceCents: number;
  lineTotalCents: number;
  unitPrice: string;
  lineTotal: string;
}

export interface Quote {
  lines: QuoteLine[];
  subtotalCents: number;
  deliveryFeeCents: number;
  totalCents: number;
  subtotal: string;
  deliveryFee: string;
  total: string;
  currency: string;
  freeDeliveryThreshold: string;
}

export interface OrderDto {
  orderNumber: string;
  status: string;
  items: Array<{ name: string; quantity: number; unitPrice: string; lineTotal: string }>;
  subtotal: string;
  deliveryFee: string;
  total: string;
  totalCents: number;
  deliveryDate: string;
  deliveryDateLabel: string;
  deliveryWindow: string;
  deliveryWindowLabel: string;
  recipient: { name: string; city: string; postalCode: string; line1: string };
  customer: { fullName: string; phone: string; email: string | null };
  giftMessage: string | null;
  isDemo: boolean;
  createdAt: string;
}

const orderInclude = {
  customer: true,
  deliveryAddress: true,
  items: { include: { flower: true } },
} satisfies Prisma.FloristOrderInclude;
type OrderWithRelations = Prisma.FloristOrderGetPayload<{ include: typeof orderInclude }>;

export class InsufficientStockError extends AppError {
  constructor(public readonly shortages: Array<{ name: string; requested: number; available: number }>) {
    super(
      "INSUFFICIENT_STOCK",
      `Not enough stock: ${shortages.map((s) => `${s.name} (requested ${s.requested}, available ${s.available})`).join("; ")}`,
      409,
      { shortages },
    );
  }
}

export class FloristService {
  constructor(private readonly db: Db) {}

  async listFlowers(filter: { search?: string; category?: string } = {}): Promise<FlowerDto[]> {
    const flowers = await this.db.flower.findMany({
      where: {
        isActive: true,
        ...(filter.category ? { category: { equals: filter.category, mode: "insensitive" } } : {}),
        ...(filter.search
          ? {
              OR: [
                { name: { contains: filter.search, mode: "insensitive" } },
                { color: { contains: filter.search, mode: "insensitive" } },
                { category: { contains: filter.search, mode: "insensitive" } },
              ],
            }
          : {}),
      },
      orderBy: [{ category: "asc" }, { name: "asc" }],
    });
    return flowers.map(toFlowerDto);
  }

  async checkInventory(identifiers: string[]): Promise<Array<{ query: string; flower: FlowerDto | null }>> {
    return Promise.all(identifiers.map(async (query) => ({ query, flower: await this.findFlower(this.db, query).then((f) => (f ? toFlowerDto(f) : null)) })));
  }

  /** Backend-side price calculation; the AI never computes prices itself. */
  async quote(items: OrderItemInput[], db: DbOrTx = this.db, options: { requireStock?: boolean } = { requireStock: true }): Promise<Quote> {
    const merged = new Map<string, { flower: Flower; quantity: number }>();
    const unknown: string[] = [];
    for (const item of items) {
      const flower = await this.findFlower(db, item.flower);
      if (!flower) {
        unknown.push(item.flower);
        continue;
      }
      const prev = merged.get(flower.id);
      merged.set(flower.id, { flower, quantity: (prev?.quantity ?? 0) + item.quantity });
    }
    if (unknown.length > 0) {
      throw new AppError("NOT_FOUND", `We don't carry: ${unknown.join(", ")}. Please choose from the catalogue.`, 404, { unknown });
    }

    const shortages = [...merged.values()]
      .filter(({ flower, quantity }) => quantity > flower.stockQuantity)
      .map(({ flower, quantity }) => ({ name: flower.name, requested: quantity, available: flower.stockQuantity }));
    if (options.requireStock !== false && shortages.length > 0) throw new InsufficientStockError(shortages);

    const lines: QuoteLine[] = [...merged.values()].map(({ flower, quantity }) => ({
      flowerId: flower.id,
      sku: flower.sku,
      name: flower.name,
      quantity,
      unitPriceCents: flower.unitPriceCents,
      lineTotalCents: flower.unitPriceCents * quantity,
      unitPrice: formatMoney(flower.unitPriceCents),
      lineTotal: formatMoney(flower.unitPriceCents * quantity),
    }));
    const subtotalCents = lines.reduce((sum, l) => sum + l.lineTotalCents, 0);
    const deliveryFeeCents = subtotalCents >= env.FLORIST_FREE_DELIVERY_THRESHOLD_CENTS ? 0 : env.FLORIST_DELIVERY_FEE_CENTS;
    const totalCents = subtotalCents + deliveryFeeCents;
    return {
      lines,
      subtotalCents,
      deliveryFeeCents,
      totalCents,
      subtotal: formatMoney(subtotalCents),
      deliveryFee: formatMoney(deliveryFeeCents),
      total: formatMoney(totalCents),
      currency: env.CURRENCY,
      freeDeliveryThreshold: formatMoney(env.FLORIST_FREE_DELIVERY_THRESHOLD_CENTS),
    };
  }

  /** Throws unless the delivery date/window can still be fulfilled. */
  validateDelivery(deliveryDate: string, window: DeliveryWindowValue): void {
    let day: Date;
    try {
      day = parseDate(deliveryDate);
    } catch (e) {
      throw new AppError("VALIDATION_ERROR", (e as Error).message);
    }
    const now = businessNow();
    const today = startOfDay(now);
    if (day < today) throw new AppError("VALIDATION_ERROR", "The delivery date is in the past.");
    if (day > addDays(today, MAX_DELIVERY_DAYS_AHEAD)) {
      throw new AppError("VALIDATION_ERROR", `Deliveries can be scheduled at most ${MAX_DELIVERY_DAYS_AHEAD} days ahead.`);
    }
    if (day.getTime() === today.getTime() && minutesSinceMidnight(now) + SAME_DAY_LEAD_MINUTES > DELIVERY_WINDOWS[window].start) {
      throw new AppError("VALIDATION_ERROR", `It's too late for a ${window.toLowerCase()} delivery today. Please choose a later window or another day.`);
    }
  }

  async previewOrder(input: PlaceOrderInput): Promise<Quote> {
    this.validateDelivery(input.deliveryDate, input.deliveryWindow);
    return this.quote(input.items);
  }

  /**
   * Places an order atomically: prices are recalculated from the database and
   * stock is decremented with a conditional UPDATE (stock >= qty). Any shortage
   * rolls the whole transaction back, so inventory can never be oversold.
   */
  async placeOrder(input: PlaceOrderInput): Promise<{ order: OrderDto; replayed: boolean }> {
    if (input.idempotencyKey) {
      const existing = await this.db.floristOrder.findUnique({ where: { idempotencyKey: input.idempotencyKey }, include: orderInclude });
      if (existing) return { order: toOrderDto(existing), replayed: true };
    }
    this.validateDelivery(input.deliveryDate, input.deliveryWindow);

    try {
      const created = await this.db.$transaction(async (tx) => {
        const quote = await this.quote(input.items, tx, { requireStock: false });
        const shortages: Array<{ name: string; requested: number; available: number }> = [];
        for (const line of quote.lines) {
          const updated = await tx.flower.updateMany({
            where: { id: line.flowerId, isActive: true, stockQuantity: { gte: line.quantity } },
            data: { stockQuantity: { decrement: line.quantity } },
          });
          if (updated.count !== 1) {
            const current = await tx.flower.findUnique({ where: { id: line.flowerId }, select: { stockQuantity: true } });
            shortages.push({ name: line.name, requested: line.quantity, available: current?.stockQuantity ?? 0 });
          }
        }
        if (shortages.length > 0) throw new InsufficientStockError(shortages);

        const phone = normalizePhone(input.customer.phone);
        const customer = await tx.customer.upsert({
          where: { phone },
          create: { fullName: input.customer.fullName, phone, email: input.customer.email ?? null },
          update: { fullName: input.customer.fullName, ...(input.customer.email ? { email: input.customer.email } : {}) },
        });
        const address = await tx.deliveryAddress.create({
          data: {
            customerId: customer.id,
            recipientName: input.recipient.name,
            recipientPhone: input.recipient.phone ? normalizePhone(input.recipient.phone) : null,
            line1: input.address.line1,
            line2: input.address.line2 ?? null,
            city: input.address.city,
            postalCode: input.address.postalCode,
            instructions: input.address.instructions ?? null,
          },
        });
        return tx.floristOrder.create({
          data: {
            orderNumber: newOrderNumber(env.DEMO_MODE),
            customerId: customer.id,
            deliveryAddressId: address.id,
            deliveryDate: parseDate(input.deliveryDate),
            deliveryWindow: input.deliveryWindow,
            subtotalCents: quote.subtotalCents,
            deliveryFeeCents: quote.deliveryFeeCents,
            totalCents: quote.totalCents,
            currency: quote.currency,
            giftMessage: input.giftMessage ?? null,
            idempotencyKey: input.idempotencyKey ?? null,
            isDemo: env.DEMO_MODE,
            items: {
              create: quote.lines.map((l) => ({
                flowerId: l.flowerId,
                quantity: l.quantity,
                unitPriceCents: l.unitPriceCents,
                lineTotalCents: l.lineTotalCents,
              })),
            },
          },
          include: orderInclude,
        });
      });
      return { order: toOrderDto(created), replayed: false };
    } catch (error) {
      if (isUniqueViolation(error, "idempotencyKey") && input.idempotencyKey) {
        const existing = await this.db.floristOrder.findUnique({ where: { idempotencyKey: input.idempotencyKey }, include: orderInclude });
        if (existing) return { order: toOrderDto(existing), replayed: true };
      }
      if (isCheckViolation(error, "Flower_stock_nonnegative")) {
        throw new AppError("INSUFFICIENT_STOCK", "Not enough stock to complete this order.", 409);
      }
      throw error;
    }
  }

  /** Cancels an order and returns its items to inventory, exactly once. */
  async cancelOrder(input: OrderLookupInput): Promise<OrderDto> {
    const updated = await this.db.$transaction(async (tx) => {
      const order = await findOwnedOrder(tx, input);
      assertCancellable(order);
      const flip = await tx.floristOrder.updateMany({
        where: { id: order.id, status: { in: [...CANCELLABLE_STATUSES] } },
        data: { status: "CANCELLED", cancelledAt: new Date() },
      });
      if (flip.count !== 1) throw new AppError("INVALID_STATE", "This order can no longer be cancelled.", 409);
      for (const item of order.items) {
        await tx.flower.update({ where: { id: item.flowerId }, data: { stockQuantity: { increment: item.quantity } } });
      }
      return tx.floristOrder.findUniqueOrThrow({ where: { id: order.id }, include: orderInclude });
    });
    return toOrderDto(updated);
  }

  async previewCancel(input: OrderLookupInput): Promise<OrderDto> {
    const order = await findOwnedOrder(this.db, input);
    assertCancellable(order);
    return toOrderDto(order);
  }

  async trackOrder(input: OrderLookupInput): Promise<OrderDto> {
    return toOrderDto(await findOwnedOrder(this.db, input));
  }

  /** Resolves a flower by id, SKU or (case-insensitive) name, tolerating simple plurals. */
  private async findFlower(db: DbOrTx, identifier: string): Promise<Flower | null> {
    const q = identifier.trim();
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(q);
    const candidates = [q, q.replace(/es$/i, ""), q.replace(/s$/i, "")];
    return db.flower.findFirst({
      where: {
        isActive: true,
        OR: [
          ...(isUuid ? [{ id: q }] : []),
          { sku: { equals: q, mode: "insensitive" as const } },
          ...candidates.map((c) => ({ name: { equals: c, mode: "insensitive" as const } })),
        ],
      },
    });
  }
}

async function findOwnedOrder(db: DbOrTx, input: OrderLookupInput): Promise<OrderWithRelations> {
  const order = await db.floristOrder.findUnique({ where: { orderNumber: input.orderNumber.toUpperCase() }, include: orderInclude });
  if (!order || order.customer.phone !== normalizePhone(input.phone)) {
    throw new AppError("VERIFICATION_FAILED", "No order matches that order number and phone number.", 404);
  }
  return order;
}

function assertCancellable(order: OrderWithRelations): void {
  if (!(CANCELLABLE_STATUSES as readonly string[]).includes(order.status)) {
    throw new AppError("INVALID_STATE", `This order is ${order.status.toLowerCase().replace(/_/g, " ")} and can no longer be cancelled.`, 409);
  }
}

export function toFlowerDto(f: Flower): FlowerDto {
  return {
    id: f.id,
    sku: f.sku,
    name: f.name,
    description: f.description,
    category: f.category,
    color: f.color,
    unitPrice: formatMoney(f.unitPriceCents),
    unitPriceCents: f.unitPriceCents,
    inStock: f.stockQuantity,
    available: f.stockQuantity > 0,
    isDemo: f.isDemo,
  };
}

export function toOrderDto(o: OrderWithRelations): OrderDto {
  return {
    orderNumber: o.orderNumber,
    status: o.status,
    items: o.items.map((i) => ({
      name: i.flower.name,
      quantity: i.quantity,
      unitPrice: formatMoney(i.unitPriceCents, o.currency),
      lineTotal: formatMoney(i.lineTotalCents, o.currency),
    })),
    subtotal: formatMoney(o.subtotalCents, o.currency),
    deliveryFee: formatMoney(o.deliveryFeeCents, o.currency),
    total: formatMoney(o.totalCents, o.currency),
    totalCents: o.totalCents,
    deliveryDate: toDateString(o.deliveryDate),
    deliveryDateLabel: formatDate(o.deliveryDate),
    deliveryWindow: o.deliveryWindow,
    deliveryWindowLabel: DELIVERY_WINDOWS[o.deliveryWindow].label,
    recipient: {
      name: o.deliveryAddress.recipientName,
      line1: o.deliveryAddress.line1,
      city: o.deliveryAddress.city,
      postalCode: o.deliveryAddress.postalCode,
    },
    customer: { fullName: o.customer.fullName, phone: maskPhone(o.customer.phone), email: maskEmail(o.customer.email) },
    giftMessage: o.giftMessage,
    isDemo: o.isDemo,
    createdAt: o.createdAt.toISOString(),
  };
}
