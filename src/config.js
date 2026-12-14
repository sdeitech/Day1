import fs from "node:fs";
import path from "node:path";

export function loadEnvFile(dir) {
  const envPath = path.join(dir, ".env");
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim();
    if (!(key in process.env)) process.env[key] = val;
  }
}

export const BUSINESSES = {
  clinical: {
    id: "clinical",
    name: "Evergreen Wellness Clinic",
    shortLabel: "Clinical Appointments",
    refPrefix: "APT",
    providers: [
      { id: "doc-meera", name: "Dr. Meera Nair", specialty: "Cardiology", slots: ["09:30", "10:00", "11:30", "15:00", "16:30"] },
      { id: "doc-arjun", name: "Dr. Arjun Rao", specialty: "Dermatology", slots: ["10:00", "11:00", "14:00", "16:00"] },
      { id: "doc-kavita", name: "Dr. Kavita Iyer", specialty: "General Medicine", slots: ["09:00", "10:30", "12:00", "15:30", "17:00"] }
    ]
  },
  flower_shop: {
    id: "flower_shop",
    name: "Petal & Stem Florist",
    shortLabel: "Flower Shop Orders",
    refPrefix: "ORD",
    catalog: [
      { id: "flw-roses", name: "Classic Red Roses (12 stems)", category: "Roses", price_inr: 1199, stock: 25 },
      { id: "flw-lilies", name: "Sunlit Lily Bouquet", category: "Lilies", price_inr: 1450, stock: 16 },
      { id: "flw-orchids", name: "Orchid Elegance Box", category: "Orchids", price_inr: 1899, stock: 10 },
      { id: "flw-peonies", name: "Pastel Peony Arrangement", category: "Peonies", price_inr: 2299, stock: 8 },
      { id: "flw-mixed", name: "Mixed Seasonal Basket", category: "Mixed", price_inr: 999, stock: 30 }
    ]
  }
};
