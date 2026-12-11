/**
 * External booking directory — real, third-party sites.
 *
 * IMPORTANT: this is a CURATED, STATIC list, not a live web search. The agent
 * has no internet access. Every entry here was checked by hand; the agent may
 * only ever return entries from this file, never a URL it made up.
 *
 * Re-verify the domains when VERIFIED_ON gets stale.
 */

export type BookingSite = {
  name: string;
  url: string;
  domain: "clinic" | "flowers";
  covers: string;
  note: string;
};

/** Date the URLs below were last confirmed by hand. */
export const VERIFIED_ON = "2026-12-11";

export const BOOKING_SITES: BookingSite[] = [
  {
    name: "Practo",
    url: "https://www.practo.com",
    domain: "clinic",
    covers: "Pan-India",
    note: "Doctor search by specialty and locality; online and in-clinic appointments.",
  },
  {
    name: "Apollo 24|7",
    url: "https://www.apollo247.com",
    domain: "clinic",
    covers: "Pan-India",
    note: "Online consultations and in-person bookings; many listings show no booking fee.",
  },
  {
    name: "Ferns N Petals (FNP)",
    url: "https://www.fnp.com",
    domain: "flowers",
    covers: "Pan-India and international",
    note: "Flowers, cakes and gifts; fast delivery windows in major metros.",
  },
  {
    name: "FlowerAura",
    url: "https://www.floweraura.com",
    domain: "flowers",
    covers: "800+ Indian cities",
    note: "Flowers and cakes; same-day delivery available in many cities.",
  },
  {
    name: "IGP",
    url: "https://www.igp.com",
    domain: "flowers",
    covers: "Pan-India and international",
    note: "Gifts and flowers; same-day delivery in select metros.",
  },
];
