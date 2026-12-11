// Tiny JSON-file database. Single process; writes are atomic (temp file + rename).
import fs from 'node:fs';
import path from 'node:path';

// workDays use JS numbering: 0 = Sunday … 6 = Saturday.
export const SEED_DOCTORS = [
  { id: 'DOC-GP1', name: 'Dr. Ananya Rao', specialty: 'General Physician', clinic: 'Downtown Clinic', fee: 40, workDays: [1, 2, 3, 4, 5, 6], start: '09:00', end: '17:00', bio: 'Family medicine, fevers, infections, routine check-ups.' },
  { id: 'DOC-GP2', name: 'Dr. Marcus Bell', specialty: 'General Physician', clinic: 'Riverside Clinic', fee: 40, workDays: [1, 2, 3, 4, 5], start: '13:00', end: '20:00', bio: 'Evening GP clinic for working professionals.' },
  { id: 'DOC-DEN1', name: 'Dr. Sofia Mendes', specialty: 'Dentist', clinic: 'Downtown Clinic', fee: 50, workDays: [1, 3, 5, 6], start: '10:00', end: '18:00', bio: 'Cleanings, fillings, root canals, tooth pain.' },
  { id: 'DOC-DER1', name: 'Dr. Kenji Watanabe', specialty: 'Dermatologist', clinic: 'Riverside Clinic', fee: 60, workDays: [2, 4, 6], start: '09:00', end: '15:00', bio: 'Skin, hair and nail conditions; acne and eczema.' },
  { id: 'DOC-PED1', name: 'Dr. Leila Haddad', specialty: 'Pediatrician', clinic: 'Downtown Clinic', fee: 45, workDays: [1, 2, 3, 4, 5], start: '09:00', end: '16:00', bio: 'Children from newborn to 16; vaccinations.' },
  { id: 'DOC-CAR1', name: 'Dr. Rahul Mehta', specialty: 'Cardiologist', clinic: 'Riverside Clinic', fee: 80, workDays: [1, 3, 5], start: '10:00', end: '16:00', bio: 'Heart health, blood pressure, ECG reviews.' },
  { id: 'DOC-ORT1', name: 'Dr. Grace Okafor', specialty: 'Orthopedist', clinic: 'Downtown Clinic', fee: 70, workDays: [2, 3, 4], start: '09:00', end: '17:00', bio: 'Bones, joints, sports injuries, back pain.' },
  { id: 'DOC-ENT1', name: 'Dr. Daniel Kim', specialty: 'ENT Specialist', clinic: 'Riverside Clinic', fee: 55, workDays: [1, 4, 6], start: '11:00', end: '17:00', bio: 'Ear, nose, throat and sinus problems.' },
  { id: 'DOC-GYN1', name: 'Dr. Priya Nair', specialty: 'Gynecologist', clinic: 'Downtown Clinic', fee: 65, workDays: [1, 2, 3, 4, 5], start: '09:00', end: '14:00', bio: "Women's health and pregnancy care." },
  { id: 'DOC-PSY1', name: 'Dr. Elena Petrova', specialty: 'Psychiatrist', clinic: 'Riverside Clinic', fee: 75, workDays: [2, 4], start: '12:00', end: '19:00', bio: 'Anxiety, depression, sleep and stress.' },
];

export const SEED_PRODUCTS = [
  { id: 'FLW-MIX', name: 'Seasonal Mixed Bouquet', price: 30, occasions: ['just-because', 'birthday', 'thank-you', 'get-well'], description: "Florist's choice of the freshest seasonal stems." },
  { id: 'FLW-TULIP', name: 'Spring Tulip Bunch', price: 35, occasions: ['birthday', 'mothers-day', 'get-well', 'just-because'], description: '15 bright tulips wrapped in kraft paper.' },
  { id: 'FLW-SUN', name: 'Sunshine Sunflower Basket', price: 38, occasions: ['birthday', 'get-well', 'congratulations', 'thank-you'], description: 'Cheerful sunflowers and daisies in a woven basket.' },
  { id: 'FLW-ROSE12', name: 'Classic Red Roses (12)', price: 45, occasions: ['romance', 'anniversary', 'valentines', 'apology'], description: 'A dozen long-stem red roses with eucalyptus.' },
  { id: 'FLW-LILY', name: 'White Lily Elegance', price: 52, occasions: ['sympathy', 'wedding', 'anniversary'], description: 'Fragrant white oriental lilies in a glass vase.' },
  { id: 'FLW-ORCH', name: 'Purple Orchid Pot', price: 60, occasions: ['housewarming', 'corporate', 'thank-you', 'congratulations'], description: 'Long-lasting potted phalaenopsis orchid.' },
  { id: 'FLW-COMBO', name: 'Roses & Chocolate Combo', price: 65, occasions: ['birthday', 'anniversary', 'romance', 'valentines'], description: '8 pink roses with a box of artisan chocolates.' },
  { id: 'FLW-WREATH', name: 'Serenity Sympathy Wreath', price: 95, occasions: ['sympathy', 'funeral'], description: 'White roses, lilies and greenery on a standing wreath.' },
  { id: 'FLW-BRIDAL', name: 'Blush Bridal Bouquet', price: 120, occasions: ['wedding', 'engagement'], description: 'Hand-tied peonies and garden roses in blush tones.' },
];

export class Store {
  /** @param {string|null} file  JSON file path, or null for an in-memory store (tests). */
  constructor(file = null) {
    this.file = file;
    let saved = {};
    if (file && fs.existsSync(file)) saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    this.data = {
      // Catalog data always comes from the seed so code changes take effect; bookings persist.
      doctors: structuredClone(SEED_DOCTORS),
      products: structuredClone(SEED_PRODUCTS),
      appointments: saved.appointments ?? [],
      flowerOrders: saved.flowerOrders ?? [],
    };
  }

  save() {
    if (!this.file) return;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    const { appointments, flowerOrders } = this.data;
    fs.writeFileSync(tmp, JSON.stringify({ appointments, flowerOrders }, null, 2));
    fs.renameSync(tmp, this.file);
  }
}
