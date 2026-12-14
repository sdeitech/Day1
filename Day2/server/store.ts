// Saved records, kept in data/records.json on this computer (never committed: data/ is git-ignored).
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { DATA_DIR } from "./config.js";
import type { UseCaseId } from "./schemas/index.js";
import type { EvidenceItem } from "./agent/validate.js";
import type { InputItem } from "./agent/provenance.js";
import type { IntakeDocument } from "./agent/document.js";

export interface SavedRecord {
  id: string;
  useCase: UseCaseId;
  record: Record<string, unknown>;
  /** Everything the person said or typed for this record, in order (with speech timings). */
  inputs: InputItem[];
  /** Where each value came from. */
  evidence: EvidenceItem[];
  /** Fields typed in by a person. */
  edited: string[];
  notes: string[];
  /** The full structured output, as exported. */
  document: IntakeDocument;
  complete: boolean;
  created_at: string;
  updated_at: string;
}

type SaveInput = Omit<SavedRecord, "id" | "created_at" | "updated_at"> & { id?: string };

const FILE = path.join(DATA_DIR, "records.json");

function readAll(): SavedRecord[] {
  try {
    return JSON.parse(fs.readFileSync(FILE, "utf8")) as SavedRecord[];
  } catch {
    return [];
  }
}

function writeAll(list: SavedRecord[]): void {
  const tmp = FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(list, null, 2));
  fs.renameSync(tmp, FILE); // atomic: a crash never leaves a half-written file
}

export const records = {
  all: (): SavedRecord[] => readAll().sort((a, b) => b.updated_at.localeCompare(a.updated_at)),

  /** Creates a record, or updates it when `id` names an existing one. */
  save(input: SaveInput): SavedRecord {
    const list = readAll();
    const now = new Date().toISOString();
    const existing = input.id ? list.find((r) => r.id === input.id) : undefined;
    if (existing) {
      const { id: _same, ...fields } = input;
      Object.assign(existing, fields, { updated_at: now });
      writeAll(list);
      return existing;
    }
    const { id: _ignored, ...fields } = input;
    const created: SavedRecord = { id: randomUUID().slice(0, 8), ...fields, created_at: now, updated_at: now };
    list.push(created);
    writeAll(list);
    return created;
  },

  remove(id: string): boolean {
    const list = readAll();
    const next = list.filter((r) => r.id !== id);
    if (next.length === list.length) return false;
    writeAll(next);
    return true;
  },
};
