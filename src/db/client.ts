import { createClient } from "@libsql/client";
import { drizzle, type LibSQLDatabase } from "drizzle-orm/libsql";
import * as schema from "./schema";

let db: LibSQLDatabase<typeof schema> | undefined;

/**
 * The shared database. It connects on first use, so routes that don't touch
 * the database (like /v1/health) work without TURSO_DATABASE_URL set.
 * Locally, leave it unset to use a SQLite file at ./local.db.
 */
export function getDb() {
  if (!db) {
    const client = createClient({
      url: process.env.TURSO_DATABASE_URL ?? "file:local.db",
      authToken: process.env.TURSO_AUTH_TOKEN,
    });
    db = drizzle(client, { schema });
  }
  return db;
}
