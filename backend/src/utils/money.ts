import { env } from "../config/env.js";

export function formatMoney(cents: number, currency: string = env.CURRENCY): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(cents / 100);
}
