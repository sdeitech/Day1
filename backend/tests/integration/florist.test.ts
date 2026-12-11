import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { createBookingAgent } from "../../src/agents/index.js";
import { createApp } from "../../src/app.js";
import { createServices } from "../../src/services/index.js";
import type { Services } from "../../src/services/index.js";
import type { PlaceOrderInput } from "../../src/validation/florist.schemas.js";
import { MONDAY, resetDatabase, TUESDAY } from "../helpers/db.js";

let services: Services;

beforeEach(async () => {
  services = createServices(await resetDatabase());
});

const order = (overrides: Partial<PlaceOrderInput> = {}): PlaceOrderInput => ({
  items: [{ flower: "Red Rose", quantity: 12 }],
  customer: { fullName: "Alex Kim", phone: "+1 555 222 3333", email: "alex@example.com" },
  recipient: { name: "Sam Kim" },
  address: { line1: "12 Garden Lane", city: "Springfield", postalCode: "62704" },
  deliveryDate: TUESDAY,
  deliveryWindow: "AFTERNOON",
  ...overrides,
});

const stockOf = async (sku: string): Promise<number> =>
  (await services.db.flower.findUniqueOrThrow({ where: { sku } })).stockQuantity;

describe("catalogue and inventory", () => {
  it("lists flowers with prices and stock, and searches by colour", async () => {
    const flowers = await services.florist.listFlowers();
    expect(flowers).toHaveLength(10);
    const red = await services.florist.listFlowers({ search: "red" });
    expect(red.map((f) => f.name).sort()).toEqual(["Carnation", "Red Rose"]);
    expect(red.find((f) => f.name === "Carnation")?.available).toBe(false);
  });

  it("resolves flowers by name, plural, SKU or id", async () => {
    const [byPlural, bySku] = await services.florist.checkInventory(["red roses", "tulip-yel"]);
    expect(byPlural?.flower?.name).toBe("Red Rose");
    expect(bySku?.flower?.name).toBe("Yellow Tulip");
  });
});

describe("pricing (calculated on the backend)", () => {
  it("computes subtotal, delivery fee and total in integer cents", async () => {
    const quote = await services.florist.quote([
      { flower: "Red Rose", quantity: 3 }, // 3 x 4.50
      { flower: "Yellow Tulip", quantity: 2 }, // 2 x 2.50
    ]);
    expect(quote.subtotalCents).toBe(1850);
    expect(quote.deliveryFeeCents).toBe(999);
    expect(quote.totalCents).toBe(2849);
    expect(quote.total).toBe("$28.49");
  });

  it("merges duplicate lines and gives free delivery above the threshold", async () => {
    const quote = await services.florist.quote([
      { flower: "Red Rose", quantity: 10 },
      { flower: "ROSE-RED", quantity: 10 },
    ]);
    expect(quote.lines).toHaveLength(1);
    expect(quote.lines[0]?.quantity).toBe(20);
    expect(quote.subtotalCents).toBe(9000);
    expect(quote.deliveryFeeCents).toBe(0);
  });

  it("rejects unknown flowers and insufficient stock", async () => {
    await expect(services.florist.quote([{ flower: "Blue Dahlia", quantity: 1 }])).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(services.florist.quote([{ flower: "Peony", quantity: 6 }])).rejects.toMatchObject({
      code: "INSUFFICIENT_STOCK",
      details: { shortages: [{ name: "Peony", requested: 6, available: 5 }] },
    });
    await expect(services.florist.quote([{ flower: "Carnation", quantity: 1 }])).rejects.toMatchObject({ code: "INSUFFICIENT_STOCK" });
  });
});

describe("orders", () => {
  it("places an order, stores backend prices and decrements stock", async () => {
    const { order: placed } = await services.florist.placeOrder(order());
    expect(placed.orderNumber).toMatch(/^DEMO-BF-[A-Z2-9]{6}$/);
    expect(placed.total).toBe("$63.99"); // 12 x 4.50 + 9.99 delivery
    expect(placed.status).toBe("CONFIRMED");
    expect(await stockOf("ROSE-RED")).toBe(108);
  });

  it("fails atomically when any line is short: no order and no stock change", async () => {
    const attempt = services.florist.placeOrder(order({ items: [{ flower: "Red Rose", quantity: 5 }, { flower: "Peony", quantity: 50 }] }));
    await expect(attempt).rejects.toMatchObject({ code: "INSUFFICIENT_STOCK" });
    expect(await stockOf("ROSE-RED")).toBe(120);
    expect(await services.db.floristOrder.count()).toBe(0);
  });

  it("never oversells under concurrent orders", async () => {
    // Orchid stock is 10; eight customers each try to buy 3.
    const attempts = await Promise.allSettled(
      Array.from({ length: 8 }, (_, i) =>
        services.florist.placeOrder(order({ items: [{ flower: "Orchid", quantity: 3 }], customer: { fullName: `Buyer ${i}`, phone: `+1555700000${i}` } })),
      ),
    );
    expect(attempts.filter((a) => a.status === "fulfilled")).toHaveLength(3);
    expect(await stockOf("ORCH-PHL")).toBe(1);
  });

  it("validates delivery dates and same-day cut-off", async () => {
    await expect(services.florist.placeOrder(order({ deliveryDate: "2026-12-31" }))).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    // "now" is 08:00 on Monday: a 09:00 morning window is under the 2h lead time, afternoon is fine.
    await expect(services.florist.placeOrder(order({ deliveryDate: MONDAY, deliveryWindow: "MORNING" }))).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
    });
    const sameDay = await services.florist.placeOrder(order({ deliveryDate: MONDAY, deliveryWindow: "AFTERNOON" }));
    expect(sameDay.order.deliveryDate).toBe(MONDAY);
  });

  it("is idempotent for retried orders", async () => {
    const first = await services.florist.placeOrder(order({ idempotencyKey: "order-key-0001" }));
    const retry = await services.florist.placeOrder(order({ idempotencyKey: "order-key-0001" }));
    expect(retry.replayed).toBe(true);
    expect(retry.order.orderNumber).toBe(first.order.orderNumber);
    expect(await stockOf("ROSE-RED")).toBe(108);
  });

  it("cancels an order once and restores inventory", async () => {
    const { order: placed } = await services.florist.placeOrder(order());
    const lookup = { orderNumber: placed.orderNumber, phone: "+15552223333" };
    const cancelled = await services.florist.cancelOrder(lookup);
    expect(cancelled.status).toBe("CANCELLED");
    expect(await stockOf("ROSE-RED")).toBe(120);
    await expect(services.florist.cancelOrder(lookup)).rejects.toMatchObject({ code: "INVALID_STATE" });
    expect(await stockOf("ROSE-RED")).toBe(120);
  });

  it("tracks an order only with the matching phone", async () => {
    const { order: placed } = await services.florist.placeOrder(order());
    expect((await services.florist.trackOrder({ orderNumber: placed.orderNumber, phone: "+1 555 222 3333" })).status).toBe("CONFIRMED");
    await expect(services.florist.trackOrder({ orderNumber: placed.orderNumber, phone: "+1 555 000 0000" })).rejects.toMatchObject({
      code: "VERIFICATION_FAILED",
    });
  });
});

describe("florist REST API", () => {
  const app = () => createApp({ services, agent: createBookingAgent(services) });

  it("quotes via the API and rejects invalid quantities", async () => {
    const ok = await request(app()).post("/api/florist/quote").send({ items: [{ flower: "Sunflower", quantity: 4 }] });
    expect(ok.status).toBe(200);
    expect(ok.body.quote.subtotal).toBe("$14.00");
    const bad = await request(app()).post("/api/florist/quote").send({ items: [{ flower: "Sunflower", quantity: 0 }] });
    expect(bad.status).toBe(400);
  });

  it("places an order with an Idempotency-Key and returns 409 when stock runs out", async () => {
    const created = await request(app()).post("/api/florist/orders").set("Idempotency-Key", "rest-order-0001").send(order());
    expect(created.status).toBe(201);
    const short = await request(app())
      .post("/api/florist/orders")
      .set("Idempotency-Key", "rest-order-0002")
      .send(order({ items: [{ flower: "Peony", quantity: 99 }] }));
    expect(short.status).toBe(409);
    expect(short.body.error.code).toBe("INSUFFICIENT_STOCK");
  });
});
