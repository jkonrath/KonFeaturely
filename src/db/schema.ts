import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

// The root of all data in Phase 1. The rest of the domain model lands with
// the endpoints that use it.
export const sandboxes = sqliteTable("sandboxes", {
  id: text("id").primaryKey(),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  expiresAt: integer("expires_at", { mode: "timestamp" }).notNull(),
});
