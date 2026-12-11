/**
 * Flower domain — the CAPABILITY layer.
 *
 * Same contract as the clinic tools: narrow, dumb, structured. All sequencing
 * decisions are made by the intelligence layer, not here.
 */

import { tool } from "@langchain/core/tools";
import * as z from "zod";
import { browseBouquets, createOrder, getZone, listOccasions, listZones } from "./data.js";

const json = (value: unknown) => JSON.stringify(value, null, 2);

export const browseCatalog = tool(
  async ({ occasion, maxPriceInr }: { occasion?: string; maxPriceInr?: number }) => {
    const matches = browseBouquets({ occasion, maxPriceInr });

    if (matches.length === 0) {
      return json({
        found: 0,
        bouquets: [],
        hint: `Nothing matched. Known occasions: ${listOccasions().join(", ")}.`,
      });
    }
    return json({ found: matches.length, bouquets: matches });
  },
  {
    name: "flowers_browse_catalog",
    description:
      "Browse the bouquet catalogue, optionally filtered by occasion and/or a maximum price in INR. " +
      "Returns bouquet ids needed for ordering, plus stock status.",
    schema: z.object({
      occasion: z
        .string()
        .optional()
        .describe("e.g. 'birthday', 'anniversary', 'sympathy'. Omit to see everything."),
      maxPriceInr: z.number().optional().describe("Upper price limit in INR."),
    }),
  },
);

export const checkDelivery = tool(
  async ({ pincode, deliveryDate }: { pincode: string; deliveryDate: string }) => {
    const zone = getZone(pincode);
    if (!zone) {
      return json({
        serviceable: false,
        hint: `We do not deliver to ${pincode}. Serviceable pincodes: ${listZones().map((zn) => `${zn.pincode} (${zn.area})`).join(", ")}.`,
      });
    }

    const today = new Date().toISOString().slice(0, 10);
    const isToday = deliveryDate === today;
    if (isToday && !zone.sameDay) {
      return json({
        serviceable: true,
        sameDayAvailable: false,
        area: zone.area,
        deliveryFeeInr: zone.feeInr,
        note: "Same-day delivery is not available for this pincode. Offer the user the next day instead.",
      });
    }

    return json({
      serviceable: true,
      sameDayAvailable: zone.sameDay,
      area: zone.area,
      deliveryFeeInr: zone.feeInr,
      deliveryDate,
    });
  },
  {
    name: "flowers_check_delivery",
    description:
      "Check whether a pincode is serviceable on a given date, and what the delivery fee is. " +
      "Always call this before placing an order — an order to an unserviceable pincode will fail.",
    schema: z.object({
      pincode: z.string().describe("6-digit Indian pincode, e.g. '411001'."),
      deliveryDate: z.string().describe("Requested delivery date, YYYY-MM-DD."),
    }),
  },
);

export const placeOrder = tool(
  async ({
    bouquetId,
    recipientName,
    pincode,
    deliveryDate,
    message,
  }: {
    bouquetId: string;
    recipientName: string;
    pincode: string;
    deliveryDate: string;
    message?: string;
  }) => {
    const result = createOrder({
      bouquetId,
      recipientName,
      pincode,
      deliveryDate,
      message: message ?? "",
    });
    if (!result.ok) return json({ error: result.error });

    return json({
      status: "CONFIRMED",
      order: result.order,
      deliveringTo: result.area,
      persisted: true,
    });
  },
  {
    name: "flowers_place_order",
    description:
      "COMMIT a flower order. This writes to the database and cannot be undone here. " +
      "Only call it with a real in-stock bouquetId and a serviceable pincode, " +
      "and only after the user has confirmed bouquet, recipient, date and address.",
    schema: z.object({
      bouquetId: z.string().describe("Bouquet id from flowers_browse_catalog, e.g. 'flw_02'."),
      recipientName: z.string().describe("Who the flowers are for."),
      pincode: z.string().describe("Delivery pincode, verified via flowers_check_delivery."),
      deliveryDate: z.string().describe("Delivery date, YYYY-MM-DD."),
      message: z.string().optional().describe("Optional gift-card message."),
    }),
  },
);

export const flowerTools = [browseCatalog, checkDelivery, placeOrder];
