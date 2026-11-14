import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll } from "vitest";

// Each test file gets its own throwaway SQLite database with every migration applied.
const file = join(tmpdir(), `konfeaturely-test-${randomUUID()}.db`);
process.env.TURSO_DATABASE_URL = `file:${file}`;
delete process.env.TURSO_AUTH_TOKEN;

const { migrate } = await import("drizzle-orm/libsql/migrator");
const { getDb } = await import("@/db/client");
const { flushBackground } = await import("@/api/background");
await migrate(getDb(), { migrationsFolder: "drizzle" });

// Let background work (webhook deliveries) finish before the database goes away.
afterAll(async () => {
  await flushBackground();
  for (const suffix of ["", "-wal", "-shm", "-journal"]) rmSync(file + suffix, { force: true });
});
