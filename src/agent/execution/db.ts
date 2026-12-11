/**
 * The real database.
 *
 * SQLite via Node's built-in `node:sqlite` — no dependency, a real file on disk,
 * real transactions, real constraints. Bookings survive restarts.
 *
 * The constraint that matters is on `appointments.slot_id`: it is UNIQUE, so
 * double-booking is impossible at the storage layer. Previously that was a
 * `taken` boolean in a JS array, which a bug or a concurrent request could walk
 * straight past. Now the second INSERT fails no matter what the agent believes.
 */

import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DATABASE_PATH } from "../../config.js";

let instance: DatabaseSync | null = null;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS doctors (
  id        TEXT PRIMARY KEY,
  name      TEXT NOT NULL,
  specialty TEXT NOT NULL,
  clinic    TEXT NOT NULL,
  city      TEXT NOT NULL,
  fee_inr   INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS slots (
  id        TEXT PRIMARY KEY,
  doctor_id TEXT NOT NULL REFERENCES doctors(id),
  date      TEXT NOT NULL,
  time      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS appointments (
  id           TEXT PRIMARY KEY,
  -- One appointment per slot, enforced by the database itself.
  slot_id      TEXT NOT NULL UNIQUE REFERENCES slots(id),
  doctor_id    TEXT NOT NULL REFERENCES doctors(id),
  patient_name TEXT NOT NULL,
  reason       TEXT NOT NULL,
  fee_inr      INTEGER NOT NULL,
  created_at   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS bouquets (
  id        TEXT PRIMARY KEY,
  name      TEXT NOT NULL,
  flowers   TEXT NOT NULL,
  occasions TEXT NOT NULL,
  price_inr INTEGER NOT NULL,
  in_stock  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS delivery_zones (
  pincode  TEXT PRIMARY KEY,
  area     TEXT NOT NULL,
  fee_inr  INTEGER NOT NULL,
  same_day INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS flower_orders (
  id             TEXT PRIMARY KEY,
  bouquet_id     TEXT NOT NULL REFERENCES bouquets(id),
  recipient_name TEXT NOT NULL,
  pincode        TEXT NOT NULL REFERENCES delivery_zones(pincode),
  delivery_date  TEXT NOT NULL,
  message        TEXT NOT NULL,
  item_inr       INTEGER NOT NULL,
  delivery_inr   INTEGER NOT NULL,
  total_inr      INTEGER NOT NULL,
  created_at     TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_slots_doctor ON slots(doctor_id, date);
CREATE INDEX IF NOT EXISTS idx_orders_pincode ON flower_orders(pincode);
`;

function isoDate(offsetDays: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

/** Catalogue data. Inserted once; real bookings are never seeded. */
function seed(db: DatabaseSync): void {
  const already = db.prepare("SELECT COUNT(*) AS n FROM doctors").get() as { n: number };
  if (already.n > 0) return;

  const doctors: [string, string, string, string, string, number][] = [
    ["doc_01", "Dr. Ananya Rao",     "Dentist",           "Smile Dental Studio", "Pune",   700],
    ["doc_02", "Dr. Vikram Shah",    "Dentist",           "CityCare Dental",     "Mumbai", 900],
    ["doc_03", "Dr. Meera Iyer",     "Dermatologist",     "GlowSkin Clinic",     "Pune",   1200],
    ["doc_04", "Dr. Rohit Nair",     "Cardiologist",      "HeartFirst Hospital", "Mumbai", 1800],
    ["doc_05", "Dr. Sneha Kulkarni", "General Physician", "Wellness Point",      "Pune",   500],
    ["doc_06", "Dr. Arjun Desai",    "Pediatrician",      "LittleSteps Clinic",  "Pune",   800],
  ];
  const bouquets: [string, string, string, string, number, number][] = [
    ["flw_01", "Crimson Romance", "red roses",                "anniversary,romance,valentine",  1499, 1],
    ["flw_02", "Sunshine Bunch",  "gerberas,sunflowers",      "birthday,congratulations",       899,  1],
    ["flw_03", "Peace Lilies",    "white lilies",             "sympathy,condolence",            1799, 1],
    ["flw_04", "Orchid Elegance", "purple orchids",           "congratulations,corporate",      2499, 1],
    ["flw_05", "Mom's Favourite", "pink carnations,roses",    "birthday,mothers day,thank you", 1199, 1],
    ["flw_06", "Tulip Joy",       "tulips",                   "get well soon,birthday",         1699, 0],
  ];
  const zones: [string, string, number, number][] = [
    ["411001", "Pune — Camp",          49,  1],
    ["411045", "Pune — Baner",         79,  1],
    ["400001", "Mumbai — Fort",        99,  0],
    ["560001", "Bengaluru — MG Road",  149, 0],
  ];

  db.exec("BEGIN");
  try {
    const insertDoctor = db.prepare("INSERT INTO doctors VALUES (?, ?, ?, ?, ?, ?)");
    for (const row of doctors) insertDoctor.run(...row);

    const insertSlot = db.prepare("INSERT INTO slots VALUES (?, ?, ?, ?)");
    const times = ["09:30", "11:00", "16:30"];
    doctors.forEach(([doctorId], docIndex) => {
      for (const dayOffset of [1, 2, 3]) {
        times.forEach((time, timeIndex) => {
          // Scatter a few pre-booked slots so availability is not uniformly empty.
          if ((docIndex + dayOffset + timeIndex) % 5 === 0) return;
          insertSlot.run(`slot_${doctorId}_${dayOffset}_${timeIndex}`, doctorId, isoDate(dayOffset), time);
        });
      }
    });

    const insertBouquet = db.prepare("INSERT INTO bouquets VALUES (?, ?, ?, ?, ?, ?)");
    for (const row of bouquets) insertBouquet.run(...row);

    const insertZone = db.prepare("INSERT INTO delivery_zones VALUES (?, ?, ?, ?)");
    for (const row of zones) insertZone.run(...row);

    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function getDb(): DatabaseSync {
  if (instance) return instance;

  if (DATABASE_PATH !== ":memory:") {
    mkdirSync(dirname(DATABASE_PATH), { recursive: true });
  }
  const db = new DatabaseSync(DATABASE_PATH);
  db.exec("PRAGMA foreign_keys = ON");
  db.exec("PRAGMA journal_mode = WAL");
  db.exec(SCHEMA);
  seed(db);

  instance = db;
  return db;
}

/** Test helper: drop everything and re-seed. Never call this from app code. */
export function resetDatabase(): void {
  const db = getDb();
  db.exec("DELETE FROM flower_orders");
  db.exec("DELETE FROM appointments");
}

export function closeDatabase(): void {
  instance?.close();
  instance = null;
}

/** Next id in a sequence, e.g. apt_0001. Called inside the caller's transaction. */
export function nextId(table: string, prefix: string): string {
  const db = getDb();
  const row = db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number };
  return `${prefix}_${String(row.n + 1).padStart(4, "0")}`;
}
