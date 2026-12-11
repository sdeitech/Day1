import { createPrismaClient } from "../../src/config/database.js";
import type { PrismaClient } from "../../src/generated/prisma/client.js";
import { seedMockData } from "../../prisma/seed.js";
import { setBusinessNowForTests } from "../../src/utils/time.js";

/** Monday 2027-01-04 08:00 business-local time. */
export const TEST_NOW = new Date("2027-01-04T08:00:00.000Z");
export const MONDAY = "2027-01-04";
export const TUESDAY = "2027-01-05";
export const SUNDAY = "2027-01-10";

let client: PrismaClient | null = null;

export function testDb(): PrismaClient {
  client ??= createPrismaClient(process.env.DATABASE_URL);
  return client;
}

/** Empties every table and reloads mock data, then pins the business clock. */
export async function resetDatabase(): Promise<PrismaClient> {
  const db = testDb();
  await db.$executeRawUnsafe(`
    TRUNCATE TABLE "FloristOrderItem", "FloristOrder", "DeliveryAddress", "Customer", "Flower",
      "Appointment", "Patient", "DoctorTimeOff", "DoctorAvailability", "Doctor", "Specialization",
      "PendingAction", "ConversationMessage", "Conversation", "IdempotencyRecord" CASCADE`);
  await seedMockData(db);
  setBusinessNowForTests(TEST_NOW);
  return db;
}

export async function doctorByName(name: string): Promise<{ id: string }> {
  return testDb().doctor.findFirstOrThrow({ where: { fullName: { contains: name } }, select: { id: true } });
}
