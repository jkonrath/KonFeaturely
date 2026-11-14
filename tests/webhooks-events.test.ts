import { createHmac } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { flushBackground } from "@/api/background";
import { getDb } from "@/db/client";
import { webhookDeliveries } from "@/db/schema";
import { processDueDeliveries, setWebhookFetch } from "@/webhooks/deliver";
import { call, contract, newSandbox } from "./helpers";

type Sent = { url: string; headers: Record<string, string>; body: string };
let sent: Sent[] = [];
let reply: () => Response | Promise<Response> = () => new Response("ok");

beforeEach(() => {
  sent = [];
  reply = () => new Response("ok");
  setWebhookFetch(async (url, init) => {
    sent.push({ url: String(url), headers: init?.headers as Record<string, string>, body: String(init?.body) });
    return reply();
  });
});
afterEach(() => flushBackground());

const FLAG = "/v1/projects/demo/flags/dark-mode";
const HOOKS = "/v1/projects/{project}/webhooks";

async function createHook(key: string, body: Record<string, unknown> = {}) {
  const res = await contract("POST", HOOKS, "/v1/projects/demo/webhooks", {
    key,
    body: { url: "https://example.com/hooks", events: ["flag.config.updated"], ...body },
  });
  expect(res.status).toBe(201);
  return res.json as { id: string; secret: string };
}

async function deliveries(key: string, hookId: string, query = "") {
  const res = await contract("GET", `${HOOKS}/{webhook}/deliveries`, `/v1/projects/demo/webhooks/${hookId}/deliveries${query}`, { key });
  return res.json.data as { id: string; status: string; attempts: number; response_code: number | null; next_attempt_at: string | null; event_id: string; event_type: string }[];
}

/** Makes every pending delivery due now. */
async function makeDue() {
  await getDb().update(webhookDeliveries).set({ nextAttemptAt: new Date(Date.now() - 1000) }).where(eq(webhookDeliveries.status, "pending"));
}

describe("audit events", () => {
  it("records flag and config changes, newest first, with diffs and the actor", async () => {
    const s = await newSandbox();
    await call("POST", "/v1/projects/demo/flags", { key: s.server, body: { key: "promo", name: "Promo", type: "boolean" } });
    await call("PATCH", "/v1/projects/demo/flags/promo", { key: s.server, body: { name: "Promo banner" } });
    await call("PATCH", "/v1/projects/demo/flags/promo", { key: s.server, body: { name: "Promo banner" } }); // no change, no event
    await call("POST", "/v1/projects/demo/flags/promo/environments/development/toggle", { key: s.server });
    await call("POST", "/v1/projects/demo/flags/promo/archive", { key: s.server });
    await call("POST", "/v1/projects/demo/flags/promo/archive", { key: s.server }); // already archived, no event
    await call("POST", "/v1/projects/demo/flags/promo/unarchive", { key: s.server });

    const { json } = await contract("GET", "/v1/projects/{project}/events", "/v1/projects/demo/events", { key: s.server });
    expect(json.data.map((e: { type: string }) => e.type)).toEqual(["flag.updated", "flag.archived", "flag.config.updated", "flag.updated", "flag.created"]);
    const [unarchived, archived, toggled, renamed, created] = json.data;
    expect(created.diff.before).toBeNull();
    expect(created.diff.after).toMatchObject({ key: "promo", name: "Promo" });
    expect(renamed.diff).toEqual({ before: { name: "Promo" }, after: { name: "Promo banner" } });
    expect(toggled.diff).toEqual({ before: { enabled: false }, after: { enabled: true } });
    expect(toggled.environment_id).toMatch(/^env_/);
    expect(archived.diff.after).toMatchObject({ archived: true });
    expect(unarchived.diff.after).toMatchObject({ archived: false, archived_at: null });
    expect(new Set(json.data.map((e: { actor_key_id: string }) => e.actor_key_id))).toEqual(new Set([s.serverKeyId]));
  });

  it("filters by type, flag, and time", async () => {
    const s = await newSandbox();
    await call("POST", `${FLAG}/environments/development/toggle`, { key: s.server });
    await call("POST", "/v1/projects/demo/flags/new-checkout/environments/development/toggle", { key: s.server });
    await call("PATCH", FLAG, { key: s.server, body: { name: "Dark" } });

    const byFlag = await contract("GET", "/v1/projects/{project}/events", "/v1/projects/demo/events?flag=dark-mode", { key: s.server });
    expect(byFlag.json.data).toHaveLength(2);
    const byType = await contract("GET", "/v1/projects/{project}/events", "/v1/projects/demo/events?type=flag.config.updated", { key: s.server });
    expect(byType.json.data).toHaveLength(2);
    const later = await contract("GET", "/v1/projects/{project}/events", "/v1/projects/demo/events?created_after=2999-01-01T00:00:00Z", { key: s.server });
    expect(later.json.data).toEqual([]);
    const paged = await contract("GET", "/v1/projects/{project}/events", "/v1/projects/demo/events?limit=2", { key: s.server });
    expect(paged.json.has_more).toBe(true);

    const missing = await contract("GET", "/v1/projects/{project}/events", "/v1/projects/demo/events?flag=nope", { key: s.server });
    expect(missing.status).toBe(404);
    const bad = await contract("GET", "/v1/projects/{project}/events", "/v1/projects/demo/events?type=flag.deleted", { key: s.server });
    expect(bad.status).toBe(400);
  });
});

describe("webhook endpoints", () => {
  it("creates, lists, reads, updates, and deletes an endpoint", async () => {
    const s = await newSandbox();
    const hook = await createHook(s.server, { description: "Slack" });
    expect(hook.secret).toMatch(/^whsec_/);

    const list = await contract("GET", HOOKS, "/v1/projects/demo/webhooks", { key: s.server });
    expect(list.json.data.map((h: { id: string }) => h.id)).toEqual([hook.id]);
    await contract("GET", `${HOOKS}/{webhook}`, `/v1/projects/demo/webhooks/${hook.id}`, { key: s.server });

    const updated = await contract("PATCH", `${HOOKS}/{webhook}`, `/v1/projects/demo/webhooks/${hook.id}`, {
      key: s.server,
      body: { enabled: false, description: null, events: ["flag.created", "flag.archived"] },
    });
    expect(updated.json).toMatchObject({ enabled: false, description: null, events: ["flag.created", "flag.archived"], secret: hook.secret });

    const deleted = await contract("DELETE", `${HOOKS}/{webhook}`, `/v1/projects/demo/webhooks/${hook.id}`, { key: s.server });
    expect(deleted.status).toBe(204);
    const gone = await contract("GET", `${HOOKS}/{webhook}`, `/v1/projects/demo/webhooks/${hook.id}`, { key: s.server });
    expect(gone.json.error).toMatchObject({ code: "resource_not_found", param: "webhook" });
  });

  it("rejects URLs that aren't public HTTPS, and bad event lists", async () => {
    const s = await newSandbox();
    for (const url of ["http://example.com/hooks", "https://localhost/hooks", "https://192.168.1.4/hooks", "https://[::1]/hooks"]) {
      const res = await contract("POST", HOOKS, "/v1/projects/demo/webhooks", { key: s.server, body: { url, events: ["flag.created"] } });
      expect(res.json.error, url).toMatchObject({ code: "invalid_webhook_url", param: "url" });
    }
    const hook = await createHook(s.server);
    const patch = await contract("PATCH", `${HOOKS}/{webhook}`, `/v1/projects/demo/webhooks/${hook.id}`, { key: s.server, body: { url: "http://example.com" } });
    expect(patch.status).toBe(422);

    const empty = await contract("POST", HOOKS, "/v1/projects/demo/webhooks", { key: s.server, body: { url: "https://example.com", events: [] } });
    expect(empty.status).toBe(400);
    const repeated = await contract("POST", HOOKS, "/v1/projects/demo/webhooks", { key: s.server, body: { url: "https://example.com", events: ["flag.created", "flag.created"] } });
    expect(repeated.status).toBe(400);
    const unknown = await contract("POST", HOOKS, "/v1/projects/demo/webhooks", { key: s.server, body: { url: "https://example.com", events: ["webhook.test"] } });
    expect(unknown.status).toBe(400);
  });

  it("is deleted with its project", async () => {
    const s = await newSandbox();
    await call("POST", "/v1/projects", { key: s.server, body: { key: "temp", name: "Temp" } });
    const hook = await contract("POST", HOOKS, "/v1/projects/temp/webhooks", { key: s.server, body: { url: "https://example.com", events: ["flag.created"] } });
    await call("DELETE", "/v1/projects/temp", { key: s.server });
    await call("POST", "/v1/projects", { key: s.server, body: { key: "temp", name: "Temp" } });
    const gone = await call("GET", `/v1/projects/temp/webhooks/${hook.json.id}`, { key: s.server });
    expect(gone.status).toBe(404);
  });
});

describe("deliveries", () => {
  it("sends signed events to subscribed endpoints only", async () => {
    const s = await newSandbox();
    const hook = await createHook(s.server);
    const other = await createHook(s.server, { events: ["flag.created"] });
    const disabled = await createHook(s.server, { enabled: false });

    await call("POST", `${FLAG}/environments/production/toggle`, { key: s.server });
    await flushBackground();

    expect(sent).toHaveLength(1);
    const [req] = sent;
    expect(req.url).toBe("https://example.com/hooks");
    const event = JSON.parse(req.body);
    expect(event).toMatchObject({ type: "flag.config.updated", actor_key_id: s.serverKeyId });

    const [, t, v1] = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(req.headers["X-KonFeaturely-Signature"])!;
    expect(v1).toBe(createHmac("sha256", hook.secret).update(`${t}.${req.body}`).digest("hex"));
    expect(Math.abs(Number(t) - Date.now() / 1000)).toBeLessThan(10);

    const [delivery] = await deliveries(s.server, hook.id);
    expect(delivery).toMatchObject({ status: "succeeded", attempts: 1, response_code: 200, next_attempt_at: null, event_id: event.id });
    expect(req.headers["X-KonFeaturely-Delivery"]).toBe(delivery.id);
    expect(await deliveries(s.server, other.id)).toEqual([]);
    expect(await deliveries(s.server, disabled.id)).toEqual([]);
  });

  it("retries on the schedule, gives up after 5 attempts, and can be retried by hand", async () => {
    const s = await newSandbox();
    const hook = await createHook(s.server);
    reply = () => new Response("nope", { status: 500 });

    await call("POST", `${FLAG}/environments/production/toggle`, { key: s.server });
    await flushBackground();
    let [d] = await deliveries(s.server, hook.id);
    expect(d).toMatchObject({ status: "pending", attempts: 1, response_code: 500 });
    const wait = Date.parse(d.next_attempt_at!) - Date.now();
    expect(wait).toBeGreaterThan(50_000);
    expect(wait).toBeLessThanOrEqual(60_000);

    // Nothing is due yet.
    await processDueDeliveries();
    expect(sent).toHaveLength(1);

    for (let attempt = 2; attempt <= 5; attempt++) {
      await makeDue();
      await processDueDeliveries();
    }
    [d] = await deliveries(s.server, hook.id);
    expect(d).toMatchObject({ status: "failed", attempts: 5, response_code: 500, next_attempt_at: null });
    expect(sent).toHaveLength(5);
    expect(new Set(sent.map((r) => r.headers["X-KonFeaturely-Delivery"])).size).toBe(1);

    const failed = await deliveries(s.server, hook.id, "?status=failed");
    expect(failed).toHaveLength(1);

    reply = () => new Response(null, { status: 204 });
    const retry = await contract(
      "POST",
      `${HOOKS}/{webhook}/deliveries/{delivery}/retry`,
      `/v1/projects/demo/webhooks/${hook.id}/deliveries/${d.id}/retry`,
      { key: s.server },
    );
    expect(retry.status).toBe(202);
    expect(retry.json).toMatchObject({ status: "pending", attempts: 5 });
    await flushBackground();
    [d] = await deliveries(s.server, hook.id);
    expect(d).toMatchObject({ status: "succeeded", attempts: 6, response_code: 204 });
  });

  it("records no response code for network errors", async () => {
    const s = await newSandbox();
    const hook = await createHook(s.server);
    reply = () => {
      throw new TypeError("fetch failed");
    };
    await call("POST", `${FLAG}/environments/production/toggle`, { key: s.server });
    await flushBackground();
    const [d] = await deliveries(s.server, hook.id);
    expect(d).toMatchObject({ status: "pending", attempts: 1, response_code: null });
  });

  it("sends a test event, even to a disabled endpoint", async () => {
    const s = await newSandbox();
    const hook = await createHook(s.server, { enabled: false });
    const test = await contract("POST", `${HOOKS}/{webhook}/test`, `/v1/projects/demo/webhooks/${hook.id}/test`, { key: s.server });
    expect(test.status).toBe(202);
    expect(test.json).toMatchObject({ event_type: "webhook.test", status: "pending", attempts: 0 });
    await flushBackground();

    expect(sent).toHaveLength(1);
    expect(JSON.parse(sent[0].body)).toMatchObject({ id: test.json.event_id, type: "webhook.test", diff: { before: null, after: null } });
    const [d] = await deliveries(s.server, hook.id);
    expect(d).toMatchObject({ status: "succeeded", attempts: 1 });

    // Test events stay out of the audit log.
    const log = await call("GET", "/v1/projects/demo/events?type=webhook.test", { key: s.server });
    expect(log.json.data).toEqual([]);
  });

  it("returns 404 for an unknown delivery or endpoint", async () => {
    const s = await newSandbox();
    const hook = await createHook(s.server);
    const res = await contract("POST", `${HOOKS}/{webhook}/deliveries/{delivery}/retry`, `/v1/projects/demo/webhooks/${hook.id}/deliveries/whd_nope/retry`, { key: s.server });
    expect(res.json.error).toMatchObject({ code: "resource_not_found", param: "delivery" });
    const noHook = await contract("POST", `${HOOKS}/{webhook}/test`, "/v1/projects/demo/webhooks/whk_nope/test", { key: s.server });
    expect(noHook.status).toBe(404);
  });
});
