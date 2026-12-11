/**
 * Flower data access — real SQL against the SQLite database.
 * Orders are persisted rows, not an array that dies with the process.
 */

import { getDb, nextId } from "../db.js";

export type Bouquet = {
  id: string;
  name: string;
  flowers: string[];
  occasions: string[];
  priceInr: number;
  inStock: boolean;
};

export type DeliveryZone = { pincode: string; area: string; feeInr: number; sameDay: boolean };

export type FlowerOrder = {
  id: string;
  bouquetId: string;
  bouquetName: string;
  recipientName: string;
  pincode: string;
  deliveryDate: string;
  message: string;
  itemInr: number;
  deliveryInr: number;
  totalInr: number;
  createdAt: string;
};

type BouquetRow = {
  id: string; name: string; flowers: string; occasions: string; price_inr: number; in_stock: number;
};
type ZoneRow = { pincode: string; area: string; fee_inr: number; same_day: number };

const toBouquet = (row: BouquetRow): Bouquet => ({
  id: row.id,
  name: row.name,
  flowers: row.flowers.split(","),
  occasions: row.occasions.split(","),
  priceInr: row.price_inr,
  inStock: row.in_stock === 1,
});

const toZone = (row: ZoneRow): DeliveryZone => ({
  pincode: row.pincode,
  area: row.area,
  feeInr: row.fee_inr,
  sameDay: row.same_day === 1,
});

export function listOccasions(): string[] {
  const rows = getDb().prepare("SELECT occasions FROM bouquets").all() as { occasions: string }[];
  return [...new Set(rows.flatMap((r) => r.occasions.split(",")))];
}

export function listZones(): DeliveryZone[] {
  const rows = getDb().prepare("SELECT * FROM delivery_zones ORDER BY pincode").all() as ZoneRow[];
  return rows.map(toZone);
}

export function getZone(pincode: string): DeliveryZone | undefined {
  const row = getDb().prepare("SELECT * FROM delivery_zones WHERE pincode = ?").get(pincode) as ZoneRow | undefined;
  return row ? toZone(row) : undefined;
}

export function browseBouquets(filter: { occasion?: string; maxPriceInr?: number }): Bouquet[] {
  const rows = getDb()
    .prepare(
      `SELECT * FROM bouquets
        WHERE (? IS NULL OR LOWER(occasions) LIKE '%' || LOWER(?) || '%'
                         OR LOWER(flowers)   LIKE '%' || LOWER(?) || '%')
          AND (? IS NULL OR price_inr <= ?)
        ORDER BY price_inr`,
    )
    .all(
      filter.occasion ?? null, filter.occasion ?? "", filter.occasion ?? "",
      filter.maxPriceInr ?? null, filter.maxPriceInr ?? 0,
    ) as BouquetRow[];
  return rows.map(toBouquet);
}

export function getBouquet(id: string): Bouquet | undefined {
  const row = getDb().prepare("SELECT * FROM bouquets WHERE id = ?").get(id) as BouquetRow | undefined;
  return row ? toBouquet(row) : undefined;
}

export function createOrder(input: {
  bouquetId: string;
  recipientName: string;
  pincode: string;
  deliveryDate: string;
  message: string;
}): { ok: true; order: FlowerOrder; area: string } | { ok: false; error: string } {
  const db = getDb();

  const bouquet = getBouquet(input.bouquetId);
  if (!bouquet) return { ok: false, error: `Unknown bouquetId '${input.bouquetId}'. Call flowers_browse_catalog first.` };
  if (!bouquet.inStock) return { ok: false, error: `'${bouquet.name}' is out of stock. Offer the user an alternative.` };

  const zone = getZone(input.pincode);
  if (!zone) return { ok: false, error: `Pincode ${input.pincode} is not serviceable. Check flowers_check_delivery first.` };

  const createdAt = new Date().toISOString();
  db.exec("BEGIN IMMEDIATE");
  try {
    const id = nextId("flower_orders", "ord");
    const total = bouquet.priceInr + zone.feeInr;
    db.prepare("INSERT INTO flower_orders VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
      id, input.bouquetId, input.recipientName, input.pincode, input.deliveryDate,
      input.message, bouquet.priceInr, zone.feeInr, total, createdAt,
    );
    db.exec("COMMIT");
    return {
      ok: true,
      area: zone.area,
      order: {
        id,
        bouquetId: bouquet.id,
        bouquetName: bouquet.name,
        recipientName: input.recipientName,
        pincode: input.pincode,
        deliveryDate: input.deliveryDate,
        message: input.message,
        itemInr: bouquet.priceInr,
        deliveryInr: zone.feeInr,
        totalInr: total,
        createdAt,
      },
    };
  } catch (error) {
    db.exec("ROLLBACK");
    return { ok: false, error: `Could not place order: ${error instanceof Error ? error.message : String(error)}` };
  }
}

export function countOrders(): number {
  return (getDb().prepare("SELECT COUNT(*) AS n FROM flower_orders").get() as { n: number }).n;
}
