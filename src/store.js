import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_STORE_PATH = path.join(__dirname, "..", "data", "store.json");

function defaultSeedData() {
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  return {
    appointments: [
      {
        appointment_id: "APT-100201",
        patient_name: "Rohan Verma",
        contact_phone: "+91 98111 22334",
        provider_id: "doc-meera",
        provider_name: "Dr. Meera Nair",
        specialty: "Cardiology",
        date: tomorrow,
        time_slot: "11:30",
        reason: "Routine blood pressure check",
        status: "Confirmed",
        created_at: new Date().toISOString()
      }
    ],
    orders: [
      {
        order_id: "ORD-500101",
        customer_name: "Ananya Kapoor",
        contact_phone: "+91 98201 55667",
        item_id: "flw-roses",
        item_name: "Classic Red Roses (12 stems)",
        quantity: 1,
        unit_price_inr: 1199,
        total_inr: 1199,
        delivery_date: tomorrow,
        delivery_address: "221 MG Road, Gurugram",
        gift_note: "Happy Anniversary!",
        status: "Confirmed",
        created_at: new Date().toISOString()
      }
    ]
  };
}

export function createStore(storePath = DEFAULT_STORE_PATH) {
  function ensureFile() {
    fs.mkdirSync(path.dirname(storePath), { recursive: true });
    if (!fs.existsSync(storePath)) {
      fs.writeFileSync(storePath, JSON.stringify(defaultSeedData(), null, 2));
    }
  }

  function read() {
    ensureFile();
    return JSON.parse(fs.readFileSync(storePath, "utf8"));
  }

  function write(data) {
    fs.mkdirSync(path.dirname(storePath), { recursive: true });
    const tmp = `${storePath}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fs.renameSync(tmp, storePath);
  }

  function reset() {
    const seed = defaultSeedData();
    write(seed);
    return seed;
  }

  function generateRef(prefix) {
    const code = Math.floor(100000 + Math.random() * 900000);
    return `${prefix}-${code}`;
  }

  return { read, write, reset, generateRef, storePath };
}
