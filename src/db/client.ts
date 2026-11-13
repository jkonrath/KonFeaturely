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
    const url = process.env.TURSO_DATABASE_URL;
    // Vercel's file system is read-only, so the local fallback can't work there.
    if (!url && process.env.VERCEL) {
      throw new Error("TURSO_DATABASE_URL is not set for this Vercel environment. Add it (and TURSO_AUTH_TOKEN) in the project's settings, then redeploy.");
    }
    const client = createClient({
      url: url ?? "file:local.db",
      authToken: process.env.TURSO_AUTH_TOKEN,
    });
    db = drizzle(client, { schema });
  }
  return db;
}
