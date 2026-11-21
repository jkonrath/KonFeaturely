import { eq, inArray, or } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { claimSandbox, createOrganization } from "@/auth/accounts";
import { flushBackground } from "@/api/background";
import { newId } from "@/api/ids";
import { deleteExpiredSandboxes } from "@/api/sandbox-cleanup";
import { getDb } from "@/db/client";
import {
  apiKeys,
  environments,
  events,
  flagConfigs,
  flags,
  idempotencyKeys,
  invitations,
  members,
  projects,
  sandboxes,
  users,
  webhookDeliveries,
  webhooks,
} from "@/db/schema";
import { setWebhookFetch } from "@/webhooks/deliver";
import { call } from "./helpers";

beforeEach(() => setWebhookFetch(async () => new Response("ok")));

async function newUser() {
  const now = new Date();
  const user = { id: newId("usr"), name: "Test Person", email: `${newId("u").toLowerCase()}@acme.example`, emailVerified: true, image: null, createdAt: now, updatedAt: now };
  await getDb().insert(users).values(user);
  return user;
}

/** A sandbox with a row in every table that an unclaimed sandbox can fill. */
async function busySandbox() {
  const { json } = await call("POST", "/v1/sandbox");
  const key = json.server_key.secret as string;
  const id = json.sandbox.id as string;
  await call("POST", "/v1/projects/demo/webhooks", { key, body: { url: "https://example.com/hooks", events: ["flag.created"] } });
  await call("POST", "/v1/projects/demo/flags", { key, body: { key: "extra", name: "Extra", type: "boolean" }, headers: { "Idempotency-Key": "abc" } });
  await flushBackground();
  return { id, key };
}

async function rowsFor(id: string) {
  const db = getDb();
  const projectIds = (await db.select({ id: projects.id }).from(projects).where(eq(projects.sandboxId, id))).map((p) => p.id);
  const flagIds = projectIds.length ? (await db.select({ id: flags.id }).from(flags).where(inArray(flags.projectId, projectIds))).map((f) => f.id) : [];
  const hookIds = projectIds.length ? (await db.select({ id: webhooks.id }).from(webhooks).where(inArray(webhooks.projectId, projectIds))).map((w) => w.id) : [];
  const count = async (rows: Promise<unknown[]>) => (await rows).length;
  return {
    sandboxes: await count(db.select().from(sandboxes).where(eq(sandboxes.id, id))),
    apiKeys: await count(db.select().from(apiKeys).where(eq(apiKeys.sandboxId, id))),
    projects: projectIds.length,
    environments: projectIds.length ? await count(db.select().from(environments).where(inArray(environments.projectId, projectIds))) : 0,
    flags: flagIds.length,
    flagConfigs: flagIds.length ? await count(db.select().from(flagConfigs).where(inArray(flagConfigs.flagId, flagIds))) : 0,
    webhooks: hookIds.length,
    deliveries: hookIds.length ? await count(db.select().from(webhookDeliveries).where(inArray(webhookDeliveries.webhookId, hookIds))) : 0,
    events: await count(db.select().from(events).where(projectIds.length ? or(eq(events.sandboxId, id), inArray(events.projectId, projectIds)) : eq(events.sandboxId, id))),
    invitations: await count(db.select().from(invitations).where(eq(invitations.sandboxId, id))),
    members: await count(db.select().from(members).where(eq(members.sandboxId, id))),
    idempotencyKeys: await count(db.select().from(idempotencyKeys).where(eq(idempotencyKeys.scope, `sbx:${id}`))),
  };
}

const expire = (id: string) => getDb().update(sandboxes).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(sandboxes.id, id));

describe("expired sandbox cleanup", () => {
  it("deletes an expired sandbox and everything in it", async () => {
    const s = await busySandbox();
    const before = await rowsFor(s.id);
    // Every table has something in it, so the test proves each one is cleared.
    // Unclaimed sandboxes can't have members or invitations.
    for (const [table, n] of Object.entries(before)) if (table !== "members" && table !== "invitations") expect(n, table).toBeGreaterThan(0);

    await expire(s.id);
    expect(await deleteExpiredSandboxes()).toContain(s.id);

    const after = await rowsFor(s.id);
    for (const [table, n] of Object.entries(after)) expect(n, table).toBe(0);
    const { json } = await call("GET", "/v1/projects", { key: s.key });
    expect(json.error.code).toBe("invalid_api_key");
  });

  it("keeps sandboxes that haven't expired", async () => {
    const s = await busySandbox();
    await deleteExpiredSandboxes();
    expect((await rowsFor(s.id)).sandboxes).toBe(1);
    expect((await call("GET", "/v1/projects", { key: s.key })).status).toBe(200);
  });

  it("never deletes a claimed organization, even with expires_at in the past", async () => {
    const s = await busySandbox();
    const user = await newUser();
    expect(await claimSandbox(user, s.key)).toMatchObject({ ok: true });
    await expire(s.id);
    const created = await createOrganization(await newUser(), "Fresh Org");
    expect(created).toMatchObject({ ok: true });

    const deleted = await deleteExpiredSandboxes(100);
    expect(deleted).not.toContain(s.id);
    expect(await rowsFor(s.id)).toMatchObject({ sandboxes: 1, members: 1 });
    expect((await call("GET", "/v1/projects", { key: s.key })).status).toBe(200);
  });

  it("deletes oldest first, up to the limit", async () => {
    const a = await busySandbox();
    const b = await busySandbox();
    await getDb().update(sandboxes).set({ expiresAt: new Date(Date.now() - 2000) }).where(eq(sandboxes.id, a.id));
    await expire(b.id);
    expect(await deleteExpiredSandboxes(1)).toEqual([a.id]);
    expect(await deleteExpiredSandboxes(1)).toEqual([b.id]);
    expect(await deleteExpiredSandboxes(1)).toEqual([]);
  });
});
