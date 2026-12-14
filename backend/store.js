import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_FILE = path.join(__dirname, "data", "appointments.json");

function readAll() {
  if (!fs.existsSync(DATA_FILE)) return [];
  const raw = fs.readFileSync(DATA_FILE, "utf-8").trim();
  return raw ? JSON.parse(raw) : [];
}

function writeAll(appointments) {
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  fs.writeFileSync(DATA_FILE, JSON.stringify(appointments, null, 2));
}

export function listAppointments() {
  return readAll();
}

export function addAppointment(appointment) {
  const appointments = readAll();
  const record = {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
    createdAt: new Date().toISOString(),
    ...appointment,
  };
  appointments.push(record);
  writeAll(appointments);
  return record;
}

export function findConflict(date, time) {
  return readAll().find((a) => a.date === date && a.time === time);
}
