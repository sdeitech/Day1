// Tiny JSON-file persistence. Everything the agent knows lives in ./data, in plain
// files you can read and edit by hand.
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { DATA_DIR } from "./config.js";

function readJson<T>(file: string, fallback: T): T {
  const p = path.join(DATA_DIR, file);
  if (!fs.existsSync(p)) return fallback;
  return JSON.parse(fs.readFileSync(p, "utf8")) as T;
}

function writeJson(file: string, value: unknown): void {
  const p = path.join(DATA_DIR, file);
  const tmp = p + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
  fs.renameSync(tmp, p); // atomic replace, so the CLI and watcher never see half a file
}

export const newId = () => randomUUID().slice(0, 8);

// ---------- Long-term memory about the user ----------
export type Memory = Record<string, { value: string; updatedAt: string }>;

export const memory = {
  all: (): Memory => readJson<Memory>("memory.json", {}),
  set(key: string, value: string) {
    const m = memory.all();
    m[key] = { value, updatedAt: new Date().toISOString() };
    writeJson("memory.json", m);
  },
  remove(key: string) {
    const m = memory.all();
    delete m[key];
    writeJson("memory.json", m);
  },
};

// ---------- Watches: "when CONDITION, do ACTION" ----------
export type Operator = "<" | "<=" | ">" | ">=";

export type WeatherCondition = {
  type: "weather";
  location: string; // e.g. "Manali, India"
  metric: "temperature_now" | "feels_like_now" | "forecast_min" | "forecast_max" | "rain_probability";
  day_offset?: number; // for forecast metrics: 0 = today, 1 = tomorrow ...
  operator: Operator;
  threshold: number;
};

export type LlmCondition = {
  type: "llm";
  question: string; // a yes/no question the agent answers with web search
};

export type Condition = WeatherCondition | LlmCondition;

export type Watch = {
  id: string;
  title: string;
  condition: Condition;
  action: string; // what to do once the condition is true
  context: string; // every detail resolved with the user up front (area, hotel, dates, budget...)
  check_every_minutes: number;
  repeat: boolean; // false = fire once, then stop
  status: "active" | "fired" | "cancelled" | "expired";
  expires_at?: string;
  created_at: string;
  last_checked_at?: string;
  last_observation?: string;
  last_met?: boolean; // repeating watches fire only when the condition turns from false to true
  fired_at?: string;
  result?: string;
};

export const watches = {
  all: (): Watch[] => readJson<Watch[]>("watches.json", []),
  save: (list: Watch[]) => writeJson("watches.json", list),
  add(w: Watch) {
    const list = watches.all();
    list.push(w);
    watches.save(list);
  },
  update(id: string, patch: Partial<Watch>) {
    const list = watches.all().map((w) => (w.id === id ? { ...w, ...patch } : w));
    watches.save(list);
  },
};

// ---------- Actions waiting for the user's OK (queued by background runs) ----------
export type PendingApproval = {
  id: string;
  tool: string;
  input: unknown;
  summary: string;
  created_at: string;
  watch_id?: string;
};

export const approvals = {
  all: (): PendingApproval[] => readJson<PendingApproval[]>("approvals.json", []),
  add(a: PendingApproval) {
    const list = approvals.all();
    list.push(a);
    writeJson("approvals.json", list);
  },
  remove(id: string) {
    writeJson("approvals.json", approvals.all().filter((a) => a.id !== id));
  },
};

// ---------- Activity log ----------
export function logActivity(line: string): void {
  fs.appendFileSync(path.join(DATA_DIR, "activity.log"), `[${new Date().toISOString()}] ${line}\n`);
}
