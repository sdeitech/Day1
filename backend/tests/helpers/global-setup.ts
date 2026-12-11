// Applies migrations to the test database once before the suite.
import { execSync } from "node:child_process";
import { config } from "dotenv";

export default function setup(): void {
  config({ quiet: true });
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error("TEST_DATABASE_URL must be set to run tests");
  execSync("npx prisma migrate deploy", { stdio: "pipe", env: { ...process.env, DATABASE_URL: url } });
}
