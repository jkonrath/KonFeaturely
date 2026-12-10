import { createRoute, type OpenAPIHono } from "@hono/zod-openapi";
import { eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { apiKeys, environments, flagConfigs, flags, projects, sandboxes, segments } from "@/db/schema";
import { generateKeySecret } from "../auth";
import type { AppEnv } from "../env";
import { defaultSlug, formatApiKey, formatProject, formatSandbox } from "../format";
import { newId } from "../ids";
import { limitSandboxCreation } from "../rate-limit";
import { ok } from "../schemas";
import { demoProjectRows } from "../seed";

export const SANDBOX_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

const createSandbox = createRoute({
  method: "post",
  path: "/v1/sandbox",
  responses: { 201: ok("The sandbox was created.") },
});

const getSandbox = createRoute({
  method: "get",
  path: "/v1/sandbox",
  responses: { 200: ok("The current sandbox.") },
});

async function newKeyRow(sandboxId: string, type: "server" | "client", name: string, now: Date) {
  const { secret, prefix, secretHash } = await generateKeySecret(type);
  const row = { id: newId("key"), sandboxId, name, type, role: type === "server" ? ("admin" as const) : null, prefix, secretHash, createdAt: now, revokedAt: null };
  return { row, secret };
}

export function registerSandbox(app: OpenAPIHono<AppEnv>) {
  app.openapi(createSandbox, async (c) => {
    await limitSandboxCreation(c);
    const now = new Date();
    const id = newId("sbx");
    const sandbox = {
      id,
      slug: defaultSlug(id),
      name: "Sandbox",
      claimedAt: null,
      createdAt: now,
      updatedAt: now,
      expiresAt: new Date(now.getTime() + SANDBOX_LIFETIME_MS),
    };
    const server = await newKeyRow(sandbox.id, "server", "Default server key", now);
    const client = await newKeyRow(sandbox.id, "client", "Default client key", now);
    const demo = demoProjectRows(sandbox.id, now);

    const db = getDb();
    await db.batch([
      db.insert(sandboxes).values(sandbox),
      db.insert(apiKeys).values([server.row, client.row]),
      db.insert(projects).values(demo.project),
      db.insert(environments).values(demo.environments),
      db.insert(segments).values(demo.segments),
      db.insert(flags).values(demo.flags),
      db.insert(flagConfigs).values(demo.configs),
    ]);

    return c.json(
      {
        sandbox: formatSandbox(sandbox),
        server_key: { ...formatApiKey(server.row), secret: server.secret },
        client_key: { ...formatApiKey(client.row), secret: client.secret },
        project: formatProject(demo.project),
      },
      201,
    );
  });

  app.openapi(getSandbox, async (c) => {
    const [sandbox] = await getDb().select().from(sandboxes).where(eq(sandboxes.id, c.var.auth.sandboxId));
    return c.json(formatSandbox(sandbox), 200);
  });
}

