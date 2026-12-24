// Simple JSON-file "database" standing in for a real clinic system / florist ERP.
// The agent never touches this directly — it only reaches data through tools.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const DB_FILE = path.join(here, "..", "data", "db.json");

function seed() {
  return {
    clinic: {
      doctors: [
        { id: "D1", name: "Dr. Anita Sharma", specialty: "General Physician", fee: 500, days: [1, 2, 3, 4, 5, 6], hours: ["09:00", "09:30", "10:00", "10:30", "11:00", "11:30", "16:00", "16:30", "17:00"] },
        { id: "D2", name: "Dr. Rohan Mehta", specialty: "Dentist", fee: 700, days: [1, 3, 5], hours: ["10:00", "11:00", "12:00", "15:00", "16:00"] },
        { id: "D3", name: "Dr. Priya Nair", specialty: "Dermatologist", fee: 900, days: [2, 4, 6], hours: ["11:00", "11:30", "12:00", "17:00", "17:30"] },
        { id: "D4", name: "Dr. Vikram Singh", specialty: "Pediatrician", fee: 600, days: [1, 2, 3, 4, 5], hours: ["09:00", "10:00", "11:00", "14:00", "15:00"] },
      ],
      appointments: [],
    },
    florist: {
      products: [
        { id: "P1", name: "Red Rose Bouquet (12 stems)", category: "bouquet", price: 1200, stock: 15 },
        { id: "P2", name: "Mixed Seasonal Bouquet", category: "bouquet", price: 950, stock: 10 },
        { id: "P3", name: "White Lily Arrangement", category: "arrangement", price: 1500, stock: 6 },
        { id: "P4", name: "Orchid in Ceramic Pot", category: "plant", price: 1800, stock: 4 },
        { id: "P5", name: "Sunflower Basket", category: "arrangement", price: 1100, stock: 8 },
        { id: "P6", name: "Sympathy Wreath", category: "wreath", price: 2500, stock: 3 },
        { id: "P7", name: "Greeting Card", category: "add-on", price: 100, stock: 100 },
        { id: "P8", name: "Chocolate Box", category: "add-on", price: 450, stock: 25 },
      ],
      deliveryFee: 150,
      orders: [],
    },
    counters: { appointment: 1000, order: 5000 },
  };
}

let db;

export function load() {
  if (db) return db;
  try {
    db = JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
  } catch {
    db = seed();
    save();
  }
  return db;
}

export function save() {
  fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
}

export function reset() {
  db = seed();
  save();
  return db;
}

export function nextId(kind) {
  load().counters[kind] += 1;
  return db.counters[kind];
}
