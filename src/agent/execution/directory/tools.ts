/**
 * External referral capability.
 *
 * What a professional concierge does when it cannot serve you itself: hand you
 * somewhere that can. This tool is how the agent stops saying a flat "no" when
 * a pincode is unserviceable or no doctor covers the user's city.
 *
 * It reads a hand-checked list. It does NOT search the web — the agent has no
 * internet access, and must never present these as live results.
 */

import { tool } from "@langchain/core/tools";
import * as z from "zod";
import { BOOKING_SITES, VERIFIED_ON } from "./data.js";

export const findBookingSites = tool(
  async ({ domain, reason }: { domain: "clinic" | "flowers"; reason?: string }) => {
    const sites = BOOKING_SITES.filter((site) => site.domain === domain);
    return JSON.stringify(
      {
        found: sites.length,
        sites,
        reason: reason ?? null,
        disclaimer:
          "These are independent third-party services, not part of our network. " +
          "We cannot book on them, see their prices, or confirm current availability. " +
          `Hand-checked list, last verified ${VERIFIED_ON}.`,
      },
      null,
      2,
    );
  },
  {
    name: "directory_find_booking_sites",
    description:
      "Look up well-known EXTERNAL websites where the user can book themselves, for " +
      "clinic appointments or flower delivery. Use this when our own network cannot " +
      "help — an unserviceable pincode, a city or specialty we do not cover, a bouquet " +
      "that is out of stock — or when the user explicitly asks where else they could book. " +
      "This returns a hand-checked static list, NOT a live web search: present the results " +
      "as suggestions to try, never as confirmed availability, and never add a URL of your own.",
    schema: z.object({
      domain: z
        .enum(["clinic", "flowers"])
        .describe("Which kind of site to list."),
      reason: z
        .string()
        .optional()
        .describe("Why you are referring out, e.g. 'we do not deliver to 560001'."),
    }),
  },
);

export const directoryTools = [findBookingSites];
