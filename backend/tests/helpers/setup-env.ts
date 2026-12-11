// Runs before every test file (vitest setupFiles), before any app module reads env.
import { config } from "dotenv";

config({ quiet: true });
process.env.NODE_ENV = "test";
process.env.AI_MODE = "mock";
process.env.DEMO_MODE = "true";
process.env.OPENAI_API_KEY = "";
process.env.BUSINESS_TIMEZONE = "UTC";
const testUrl = process.env.TEST_DATABASE_URL;
if (!testUrl) throw new Error("TEST_DATABASE_URL must be set to run tests (see .env.example)");
if (testUrl === process.env.DATABASE_URL) throw new Error("TEST_DATABASE_URL must differ from DATABASE_URL: tests wipe the database");
process.env.DATABASE_URL = testUrl;
