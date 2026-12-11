/**
 * Seeds the database with clearly-labelled MOCK data (isDemo = true).
 * Safe to re-run: records are upserted by unique name/SKU.
 * Refuses to run in production unless ALLOW_MOCK_SEED=true.
 *
 *   npm run db:seed
 */
import "dotenv/config";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createPrismaClient } from "../src/config/database.js";
import type { PrismaClient } from "../src/generated/prisma/client.js";
import { MOCK_DOCTORS, MOCK_SPECIALIZATIONS } from "./mock-data/clinic.mock.js";
import { MOCK_FLOWERS } from "./mock-data/florist.mock.js";

const toMinutes = (hhmm: string): number => {
  const [h, m] = hhmm.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

export async function seedMockData(db: PrismaClient): Promise<void> {
  for (const s of MOCK_SPECIALIZATIONS) {
    await db.specialization.upsert({ where: { name: s.name }, create: s, update: { description: s.description } });
  }

  for (const d of MOCK_DOCTORS) {
    const specialization = await db.specialization.findUniqueOrThrow({ where: { name: d.specialization } });
    const existing = await db.doctor.findFirst({ where: { fullName: d.fullName, isDemo: true } });
    const doctor = existing
      ? await db.doctor.update({
          where: { id: existing.id },
          data: { specializationId: specialization.id, bio: d.bio, consultationFeeCents: d.consultationFeeCents, isActive: true },
        })
      : await db.doctor.create({
          data: { fullName: d.fullName, specializationId: specialization.id, bio: d.bio, consultationFeeCents: d.consultationFeeCents, isDemo: true },
        });
    await db.doctorAvailability.deleteMany({ where: { doctorId: doctor.id } });
    await db.doctorAvailability.createMany({
      data: d.schedule.flatMap((block) =>
        block.days.map((dayOfWeek) => ({
          doctorId: doctor.id,
          dayOfWeek,
          startMinute: toMinutes(block.start),
          endMinute: toMinutes(block.end),
          slotMinutes: block.slotMinutes ?? 30,
        })),
      ),
    });
  }

  for (const f of MOCK_FLOWERS) {
    await db.flower.upsert({
      where: { sku: f.sku },
      create: { ...f, isDemo: true },
      update: { name: f.name, category: f.category, color: f.color, unitPriceCents: f.unitPriceCents, stockQuantity: f.stockQuantity, description: f.description, isActive: true },
    });
  }
}

async function main(): Promise<void> {
  if (process.env.NODE_ENV === "production" && process.env.ALLOW_MOCK_SEED !== "true") {
    throw new Error("Refusing to seed MOCK data into a production database (set ALLOW_MOCK_SEED=true to override).");
  }
  const db = createPrismaClient();
  try {
    await seedMockData(db);
    console.log(`[seed] MOCK data ready: ${MOCK_DOCTORS.length} demo doctors, ${MOCK_FLOWERS.length} demo flowers.`);
  } finally {
    await db.$disconnect();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exit(1);
  });
}
