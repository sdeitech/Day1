import { randomInt } from "node:crypto";

// No ambiguous characters (0/O, 1/I/L).
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

function randomCode(length: number): string {
  let out = "";
  for (let i = 0; i < length; i++) out += ALPHABET[randomInt(ALPHABET.length)];
  return out;
}

/** Appointment reference, e.g. CW-7KQ2MX. Demo bookings get a DEMO- prefix. */
export const newAppointmentReference = (demo: boolean): string => `${demo ? "DEMO-" : ""}CW-${randomCode(6)}`;
/** Florist order number, e.g. BF-9TXR4A. */
export const newOrderNumber = (demo: boolean): string => `${demo ? "DEMO-" : ""}BF-${randomCode(6)}`;
