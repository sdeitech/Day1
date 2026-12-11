import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client.js";
import { env } from "./env.js";

export type Db = PrismaClient;
/** The client type available inside an interactive transaction. */
export type TxClient = Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0];
/** Either the root client or a transaction client. */
export type DbOrTx = PrismaClient | TxClient;

export function createPrismaClient(databaseUrl: string = env.DATABASE_URL): PrismaClient {
  const adapter = new PrismaPg({ connectionString: databaseUrl });
  return new PrismaClient({ adapter });
}

export const prisma: PrismaClient = createPrismaClient();
