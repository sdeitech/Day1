// Tiny JSON-file database with transactional writes.
// Single process only: for several servers, swap this for SQLite/Postgres (same transact() API).
import fs from 'node:fs';
import path from 'node:path';

// rate = Sun–Thu nights, weekendRate = Fri & Sat nights.
export const SEED_ROOMS = [
  { id: 'STD', name: 'Standard Queen', inventory: 8, maxGuests: 2, rate: 90, weekendRate: 110, size: '22 m²', amenities: ['queen bed', 'city view', 'free Wi-Fi'] },
  { id: 'DLX', name: 'Deluxe King', inventory: 6, maxGuests: 3, rate: 130, weekendRate: 160, size: '30 m²', amenities: ['king bed', 'lake view', 'sofa bed', 'free Wi-Fi'] },
  { id: 'FAM', name: 'Family Suite', inventory: 3, maxGuests: 5, rate: 210, weekendRate: 250, size: '48 m²', amenities: ['2 bedrooms', 'kitchenette', 'kids welcome pack'] },
  { id: 'EXE', name: 'Executive Suite', inventory: 2, maxGuests: 2, rate: 280, weekendRate: 320, size: '55 m²', amenities: ['king bed', 'lounge access', 'bathtub', 'late checkout'] },
];

export const SEED_TABLES = [
  ...[1, 2, 3, 4, 5, 6].map((i) => ({ id: `T2-${i}`, seats: 2, area: i <= 3 ? 'window' : 'main hall' })),
  ...[1, 2, 3, 4, 5].map((i) => ({ id: `T4-${i}`, seats: 4, area: i <= 2 ? 'terrace' : 'main hall' })),
  { id: 'T6-1', seats: 6, area: 'main hall' },
  { id: 'T6-2', seats: 6, area: 'terrace' },
  { id: 'T8-1', seats: 8, area: 'private room' },
];

export const MENU_HIGHLIGHTS = [
  'Wood-fired lake trout with lemon butter',
  'Wild mushroom risotto (vegetarian)',
  'Slow-cooked lamb shank',
  'Paneer tikka platter (vegetarian)',
  'Chocolate fondant with vanilla ice cream',
];

export class Store {
  /** @param {string|null} file  JSON file path, or null for an in-memory store (tests). */
  constructor(file = null) {
    this.file = file;
    let saved = {};
    if (file && fs.existsSync(file)) saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    this.data = {
      // Catalog data always comes from the seed; bookings persist.
      rooms: structuredClone(SEED_ROOMS),
      tables: structuredClone(SEED_TABLES),
      stays: saved.stays ?? [],
      reservations: saved.reservations ?? [],
    };
  }

  /**
   * Run `fn(draft)` on a copy of the data. If it throws, nothing changes. If it returns,
   * the copy is written to disk FIRST and only then becomes the live data, so a failed
   * write (disk full, permissions) can never leave a half-applied booking in memory.
   */
  transact(fn) {
    const draft = structuredClone(this.data);
    const result = fn(draft);
    this.#write(draft);
    this.data = draft;
    return result;
  }

  #write(data) {
    if (!this.file) return;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ stays: data.stays, reservations: data.reservations }, null, 2));
    fs.renameSync(tmp, this.file);
  }
}
