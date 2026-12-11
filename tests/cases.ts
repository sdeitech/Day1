/**
 * ROUTING TEST CASES — the "does the agent understand the query" dataset.
 *
 * This is the file to edit when you want to test a new phrasing. Each case is
 * one user query plus the domain the router is supposed to pick.
 *
 * `expect` may list more than one domain when a query is genuinely ambiguous
 * and more than one answer is defensible.
 */

import type { Domain } from "../src/agent/execution/registry.js";

export type RoutingCase = {
  id: string;
  query: string;
  /** Acceptable routing outcomes. First one is the ideal answer. */
  expect: Domain[];
  /** What this case is probing — shown in the report. */
  probes: string;
  /** Marks cases designed to defeat keyword matching. */
  tricky?: boolean;
};

export const ROUTING_CASES: RoutingCase[] = [
  // ─── Clinic: unambiguous ────────────────────────────────────────────────
  {
    id: "clinic-symptom",
    query: "I've had a toothache for three days, can I see someone in Pune?",
    expect: ["clinic"],
    probes: "symptom with no specialty named",
  },
  {
    id: "clinic-specialty",
    query: "Book me a dermatologist in Pune",
    expect: ["clinic"],
    probes: "explicit specialty + city",
  },
  {
    id: "clinic-child",
    query: "My son has a fever, is a pediatrician free tomorrow?",
    expect: ["clinic"],
    probes: "third-party patient",
  },
  {
    id: "clinic-serious",
    query: "I need to see someone about chest pain",
    expect: ["clinic"],
    probes: "symptom to cardiology",
  },

  // ─── Flowers: unambiguous ───────────────────────────────────────────────
  {
    id: "flowers-birthday",
    query: "Send a birthday bouquet to my mum at 411045 tomorrow",
    expect: ["flowers"],
    probes: "occasion + pincode + date",
  },
  {
    id: "flowers-anniversary",
    query: "I want red roses delivered for my anniversary",
    expect: ["flowers"],
    probes: "flower type + occasion",
  },
  {
    id: "flowers-browse",
    query: "What bouquets do you have under 1000 rupees?",
    expect: ["flowers"],
    probes: "catalogue question, not yet an order",
  },
  {
    id: "flowers-sympathy",
    query: "Order lilies for a funeral, deliver to 400001",
    expect: ["flowers"],
    probes: "sympathy occasion",
  },

  // ─── Tricky: intent must beat vocabulary ────────────────────────────────
  {
    id: "tricky-blooming-skin",
    query: "Something is blooming on my skin",
    expect: ["clinic"],
    probes: "flower word, medical intent",
    tricky: true,
  },
  {
    id: "tricky-unwell-gift",
    query: "My mum is unwell, send her something nice to cheer her up",
    expect: ["flowers"],
    probes: "illness word, gift intent",
    tricky: true,
  },
  {
    id: "tricky-rose-rash",
    query: "I have a rash that looks like rose petals, should I get it checked?",
    expect: ["clinic"],
    probes: "two flower words, medical intent",
    tricky: true,
  },
  {
    id: "tricky-get-well",
    query: "A friend is in hospital — can you get something delivered to her ward at 411001?",
    expect: ["flowers"],
    probes: "hospital context, delivery intent",
    tricky: true,
  },
  {
    id: "tricky-heart",
    query: "My heart has been racing all week and it's scaring me",
    expect: ["clinic"],
    probes: "'heart' is romantic vocabulary, here it is a symptom",
    tricky: true,
  },

  // ─── Both systems in one request ────────────────────────────────────────
  {
    id: "both-doctor-and-flowers",
    query: "Book me a skin doctor and send flowers to 411001 for my sister",
    expect: ["both"],
    probes: "two jobs in one sentence",
  },
  {
    id: "both-dentist-bouquet",
    query: "I need a dentist appointment and a bouquet for my wife's birthday",
    expect: ["both"],
    probes: "two jobs, different people",
  },

  // ─── Conversation, not booking ──────────────────────────────────────────
  {
    id: "talk-greeting",
    query: "Hi there!",
    expect: ["smalltalk"],
    probes: "bare greeting arms no tools",
  },
  {
    id: "talk-capabilities",
    query: "What can you help me with?",
    expect: ["smalltalk"],
    probes: "capability question",
  },

  // ─── Too vague to act on ────────────────────────────────────────────────
  {
    id: "vague-book-something",
    query: "I need to book something",
    expect: ["unclear"],
    probes: "booking intent, no domain — must ask, not guess",
  },
  {
    id: "vague-tomorrow",
    query: "Can you sort something out for tomorrow?",
    expect: ["unclear"],
    probes: "no domain signal at all",
  },
  {
    id: "vague-order",
    query: "Can you help me with an order?",
    expect: ["unclear", "flowers"],
    probes: "'order' leans florist but is not conclusive",
  },
];

/**
 * MULTI-TURN CASES — does the router keep the domain on a follow-up?
 * `priorDomain` simulates a conversation already in flight.
 */
export type FollowUpCase = {
  id: string;
  priorDomain: Domain;
  history: string;
  query: string;
  expect: Domain[];
  probes: string;
};

export const FOLLOW_UP_CASES: FollowUpCase[] = [
  {
    id: "followup-confirm-clinic",
    priorDomain: "clinic",
    history: "User: I need a dentist in Pune\nAssistant: Dr. Ananya Rao has 09:30 and 11:00 free tomorrow.",
    query: "yes, book the 11am one",
    expect: ["clinic"],
    probes: "bare confirmation keeps the clinic domain",
  },
  {
    id: "followup-confirm-flowers",
    priorDomain: "flowers",
    history: "User: birthday flowers for my mum\nAssistant: Sunshine Bunch is ₹899. Which pincode?",
    query: "411045, and make it tomorrow",
    expect: ["flowers"],
    probes: "bare detail keeps the florist domain",
  },
  {
    id: "followup-switch",
    priorDomain: "clinic",
    history: "User: book me a dentist\nAssistant: Booked — Dr. Ananya Rao, tomorrow 09:30.",
    query: "great. now send a bouquet to my wife at 411001",
    expect: ["flowers"],
    probes: "explicit topic switch must override the carried-over domain",
  },
];
