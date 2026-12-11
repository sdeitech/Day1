/**
 * Starts a local, persistent PostgreSQL server for development and tests using
 * the `embedded-postgres` package (real PostgreSQL binaries, no root, no Docker).
 *
 * Data lives in backend/.local-postgres (git-ignored). Stop with Ctrl+C.
 * If you already run PostgreSQL yourself, skip this and set DATABASE_URL.
 *
 *   npm run db:local
 */
import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import EmbeddedPostgres from "embedded-postgres";

const port = Number(process.env.LOCAL_DB_PORT ?? 55432);
const user = process.env.LOCAL_DB_USER ?? "booking";
const password = process.env.LOCAL_DB_PASSWORD ?? "booking_dev_password";
const databaseDir = path.resolve(process.cwd(), ".local-postgres");
const databases = ["booking_dev", "booking_test"];

async function main(): Promise<void> {
  const firstRun = !fs.existsSync(path.join(databaseDir, "PG_VERSION"));
  const pg = new EmbeddedPostgres({ databaseDir, user, password, port, persistent: true });

  if (firstRun) {
    console.log(`[local-db] initialising cluster in ${databaseDir}`);
    await pg.initialise();
  }
  await pg.start();

  const client = pg.getPgClient("postgres", "localhost");
  await client.connect();
  for (const name of databases) {
    const exists = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [name]);
    if (exists.rowCount === 0) {
      await pg.createDatabase(name);
      console.log(`[local-db] created database ${name}`);
    }
  }
  await client.end();

  console.log(`[local-db] PostgreSQL ready on localhost:${port} (user "${user}") — databases: ${databases.join(", ")}`);
  console.log("[local-db] press Ctrl+C to stop");

  const shutdown = async (): Promise<void> => {
    console.log("\n[local-db] stopping…");
    await pg.stop();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

main().catch((error: unknown) => {
  console.error("[local-db] failed to start:", error);
  process.exit(1);
});
