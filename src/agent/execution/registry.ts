/**
 * Maps a routing decision onto a set of capabilities.
 *
 * This is the hinge between the two layers: the intelligence layer picks a
 * `Domain`, and this registry decides which tools the reasoning model is even
 * allowed to see. An agent booking a dentist is never shown the flower tools,
 * so it cannot mis-fire across domains.
 */

import type { StructuredToolInterface } from "@langchain/core/tools";
import { clinicTools } from "./clinic/tools.js";
import { directoryTools } from "./directory/tools.js";
import { searchTools } from "./search/tools.js";
import { flowerTools } from "./flowers/tools.js";

export const DOMAINS = ["clinic", "flowers", "both", "smalltalk", "unclear"] as const;
export type Domain = (typeof DOMAINS)[number];

export function toolsForDomain(domain: Domain): StructuredToolInterface[] {
  switch (domain) {
    // The directory is cross-cutting: whichever system we are in, we may need
    // to refer the user elsewhere when we cannot serve them.
    case "clinic":
      return [...clinicTools, ...directoryTools, ...searchTools];
    case "flowers":
      return [...flowerTools, ...directoryTools, ...searchTools];
    case "both":
      return [...clinicTools, ...flowerTools, ...directoryTools, ...searchTools];
    case "smalltalk":
    case "unclear":
      // No capabilities on purpose: the agent should talk, not book.
      return [];
  }
}

export const ALL_TOOLS: StructuredToolInterface[] = [
  ...clinicTools,
  ...flowerTools,
  ...directoryTools,
  ...searchTools,
];
