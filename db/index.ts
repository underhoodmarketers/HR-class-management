import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";
import { currentSchool } from "@/lib/tenant";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error("DATABASE_URL is not set. Copy .env.example to .env and fill it in.");
}

/**
 * One connection pool per school, each locked to that school's own Postgres
 * schema (search_path) — so every query in the app reaches only the current
 * school's tables, with no school filter needed in the queries themselves.
 */
type Client = ReturnType<typeof postgres>;
const globalForDb = globalThis as unknown as { schoolClients?: Map<string, Client> };
const clients = (globalForDb.schoolClients ??= new Map<string, Client>());

const SCHEMA_NAME = /^[a-z_][a-z0-9_]{0,62}$/;

function clientForSchema(dbSchema: string): Client {
  if (!SCHEMA_NAME.test(dbSchema)) throw new Error(`Invalid school schema: ${dbSchema}`);
  let client = clients.get(dbSchema);
  if (!client) {
    client = postgres(connectionString!, {
      max: 3,
      idle_timeout: 20,
      // pg_catalog stays implicit; nothing else is reachable unqualified.
      connection: { options: `-c search_path=${dbSchema}` },
    });
    // Same raw date/time handling drizzle sets up for its own client.
    const raw = (val: unknown) => val;
    for (const type of ["1184", "1082", "1083", "1114"]) {
      client.options.parsers[type as unknown as number] = raw;
      client.options.serializers[type as unknown as number] = raw;
    }
    client.options.serializers["114" as unknown as number] = raw;
    client.options.serializers["3802" as unknown as number] = raw;
    clients.set(dbSchema, client);
  }
  return client;
}

async function schoolClient(): Promise<Client> {
  return clientForSchema((await currentSchool()).dbSchema);
}

/**
 * Stands in for a postgres client: drizzle only calls unsafe() (and
 * .values() on its result) and begin(). Each call is sent to the current
 * school's pool when it actually runs.
 */
const router = {
  options: { parsers: {} as Record<string, unknown>, serializers: {} as Record<string, unknown> },
  unsafe(query: string, params?: unknown[]) {
    return {
      then<A, B>(resolve?: (v: unknown) => A, reject?: (e: unknown) => B) {
        return schoolClient()
          .then((c) => c.unsafe(query, params as never[]))
          .then(resolve, reject);
      },
      values() {
        return schoolClient().then((c) => c.unsafe(query, params as never[]).values());
      },
    };
  },
  begin(fn: (tx: Client) => Promise<unknown>) {
    return schoolClient().then((c) => c.begin(fn as never));
  },
};

export const db = drizzle(router as unknown as Client, { schema });
export { schema };
