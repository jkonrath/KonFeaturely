import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { BASE_URL, call, contract, unique } from "./client";

// The live contract suite: walks every endpoint of a deployed API in order and
// checks each response against openapi/konfeaturely.yaml. It needs nothing but
// the base URL, because it starts by creating its own sandbox.
//
// Each API key gets 60 requests a minute, so the suite spreads its calls over
// a few keys: `admin` (from the sandbox), `ops` (a second server key it
// creates), and the client key for evaluations.

const localSpec = parse(readFileSync(new URL("../../openapi/konfeaturely.yaml", import.meta.url), "utf8"));

let admin = "";
let ops = "";
let client = "";
let project = "";
let flagId = "";
let hookId = "";

describe(`live API at ${BASE_URL}`, () => {
  it("is up and serves the spec it was built from", async () => {
    const health = await contract("GET", "/v1/health", "/v1/health");
    expect(health.json.status).toBe("ok");

    const res = await fetch(`${BASE_URL}/openapi.yaml`);
    expect(res.status).toBe(200);
    const served = parse(await res.text());
    expect(served.info.version).toBe(localSpec.info.version);
    expect(Object.keys(served.paths)).toEqual(Object.keys(localSpec.paths));
  });

  it("creates a sandbox, and replays it for a repeated Idempotency-Key", async () => {
    const headers = { "Idempotency-Key": `live-${unique()}` };
    const created = await contract("POST", "/v1/sandbox", "/v1/sandbox", { headers });
    expect(created.status).toBe(201);
    admin = created.json.server_key.secret;
    client = created.json.client_key.secret;

    const replay = await contract("POST", "/v1/sandbox", "/v1/sandbox", { headers });
    expect(replay.json.sandbox.id).toBe(created.json.sandbox.id);
    expect(replay.res.headers.get("Idempotent-Replayed")).toBe("true");
  });

  it("authenticates, rate-limits, and tags every response", async () => {
    const sandbox = await contract("GET", "/v1/sandbox", "/v1/sandbox", { key: admin });
    expect(sandbox.res.headers.get("X-RateLimit-Limit")).toBe("60");
    expect(Number(sandbox.res.headers.get("X-RateLimit-Remaining"))).toBeLessThan(60);
    expect(sandbox.res.headers.get("X-Request-Id")).toMatch(/^req_/);

    const missing = await contract("GET", "/v1/sandbox", "/v1/sandbox");
    expect(missing.json.error.code).toBe("missing_api_key");
    const wrong = await contract("GET", "/v1/sandbox", "/v1/sandbox", { key: "kf_sk_not-a-real-key" });
    expect(wrong.json.error.code).toBe("invalid_api_key");
    const clientKey = await contract("GET", "/v1/projects", "/v1/projects", { key: client });
    expect(clientKey.json.error.code).toBe("client_key_not_allowed");
  });

  it("manages API keys", async () => {
    const created = await contract("POST", "/v1/api-keys", "/v1/api-keys", { key: admin, body: { type: "server", name: "Live tests" } });
    expect(created.status).toBe(201);
    ops = created.json.secret;

    const spare = await contract("POST", "/v1/api-keys", "/v1/api-keys", { key: admin, body: { type: "client" } });
    const list = await contract("GET", "/v1/api-keys", "/v1/api-keys?limit=2", { key: admin });
    expect(list.json.data).toHaveLength(2);
    expect(list.json.has_more).toBe(true);
    const page2 = await contract("GET", "/v1/api-keys", `/v1/api-keys?limit=2&cursor=${list.json.next_cursor}`, { key: admin });
    expect(page2.json.data.length).toBeGreaterThan(0);

    const revoked = await contract("DELETE", "/v1/api-keys/{api_key}", `/v1/api-keys/${spare.json.id}`, { key: admin });
    expect(revoked.json.revoked_at).not.toBeNull();
    const reuse = await contract("GET", "/v1/sandbox", "/v1/sandbox", { key: spare.json.secret });
    expect(reuse.status).toBe(401);
  });

  it("manages projects and environments", async () => {
    project = `live-${unique()}`;
    const created = await contract("POST", "/v1/projects", "/v1/projects", { key: admin, body: { key: project, name: "Live test project" } });
    expect(created.status).toBe(201);
    const dup = await contract("POST", "/v1/projects", "/v1/projects", { key: admin, body: { key: project, name: "Again" } });
    expect(dup.json.error.code).toBe("key_already_exists");

    await contract("GET", "/v1/projects", "/v1/projects?q=live", { key: admin });
    await contract("GET", "/v1/projects/{project}", `/v1/projects/${project}`, { key: admin });
    const renamed = await contract("PATCH", "/v1/projects/{project}", `/v1/projects/${project}`, { key: admin, body: { name: "Live tests" } });
    expect(renamed.json.name).toBe("Live tests");

    const envs = await contract("GET", "/v1/projects/{project}/environments", `/v1/projects/${project}/environments`, { key: admin });
    expect(envs.json.data.length).toBeGreaterThan(0);
    const ENV = "/v1/projects/{project}/environments/{environment}";
    const qa = await contract("POST", "/v1/projects/{project}/environments", `/v1/projects/${project}/environments`, { key: admin, body: { key: "qa", name: "QA" } });
    expect(qa.status).toBe(201);
    await contract("GET", ENV, `/v1/projects/${project}/environments/qa`, { key: admin });
    await contract("PATCH", ENV, `/v1/projects/${project}/environments/qa`, { key: admin, body: { name: "Quality" } });
    const deleted = await contract("DELETE", ENV, `/v1/projects/${project}/environments/qa`, { key: admin });
    expect(deleted.status).toBe(204);
    const gone = await contract("GET", ENV, `/v1/projects/${project}/environments/qa`, { key: admin });
    expect(gone.json.error.code).toBe("resource_not_found");
  });

  it("manages flags", async () => {
    const FLAGS = "/v1/projects/{project}/flags";
    const created = await contract("POST", FLAGS, `/v1/projects/${project}/flags`, {
      key: admin,
      body: {
        key: "checkout-copy",
        name: "Checkout copy",
        type: "string",
        variations: [
          { key: "control", value: "Buy now" },
          { key: "friendly", value: "Let's go" },
        ],
        tags: ["live"],
      },
    });
    expect(created.status).toBe(201);
    flagId = created.json.id;

    const bad = await contract("POST", FLAGS, `/v1/projects/${project}/flags`, {
      key: admin,
      body: { key: "broken", name: "Broken", type: "number", variations: [{ key: "a", value: "text" }, { key: "b", value: 2 }] },
    });
    expect(bad.status).toBe(422);

    const tagged = await contract("GET", FLAGS, `/v1/projects/${project}/flags?tag=live`, { key: admin });
    expect(tagged.json.data.map((f: { id: string }) => f.id)).toEqual([flagId]);
    await contract("GET", `${FLAGS}/{flag}`, `/v1/projects/${project}/flags/checkout-copy`, { key: admin });
    await contract("PATCH", `${FLAGS}/{flag}`, `/v1/projects/${project}/flags/checkout-copy`, { key: admin, body: { description: "Button text" } });
    const archived = await contract("POST", `${FLAGS}/{flag}/archive`, `/v1/projects/${project}/flags/checkout-copy/archive`, { key: admin });
    expect(archived.json.archived).toBe(true);
    const restored = await contract("POST", `${FLAGS}/{flag}/unarchive`, `/v1/projects/${project}/flags/checkout-copy/unarchive`, { key: admin });
    expect(restored.json.archived).toBe(false);
  });

  it("configures a flag per environment", async () => {
    const CONFIG = "/v1/projects/{project}/flags/{flag}/environments/{environment}";
    const path = `/v1/projects/${project}/flags/checkout-copy/environments/production`;
    await contract("GET", CONFIG, path, { key: ops });
    const put = await contract("PUT", CONFIG, path, {
      key: ops,
      body: {
        enabled: true,
        default_variation: "control",
        off_variation: "control",
        rules: [{ attribute: "plan", operator: "in", values: ["pro"], variation: "friendly" }],
        rollout: { bucket_by: "key", weights: [{ variation: "control", weight: 50 }, { variation: "friendly", weight: 50 }] },
      },
    });
    expect(put.json.rules).toHaveLength(1);

    const unknown = await contract("PUT", CONFIG, path, { key: ops, body: { enabled: true, default_variation: "nope", off_variation: "control" } });
    expect(unknown.json.error.code).toBe("unknown_variation");

    const toggled = await contract("POST", `${CONFIG}/toggle`, `${path}/toggle`, { key: ops, body: { enabled: false } });
    expect(toggled.json.enabled).toBe(false);
    await contract("POST", `${CONFIG}/toggle`, `${path}/toggle`, { key: ops });
  });

  it("manages segments and targets them", async () => {
    const SEGMENTS = "/v1/projects/{project}/segments";
    const SEGMENT = `${SEGMENTS}/{segment}`;
    const CONFIG = "/v1/projects/{project}/flags/{flag}/environments/{environment}";
    const segment = `/v1/projects/${project}/segments/beta-testers`;
    const config = `/v1/projects/${project}/flags/checkout-copy/environments/staging`;
    const created = await contract("POST", SEGMENTS, `/v1/projects/${project}/segments`, {
      key: admin,
      body: { key: "beta-testers", name: "Beta testers", included: ["user-1"], conditions: [{ attribute: "plan", operator: "in", values: ["beta"] }] },
    });
    expect(created.status).toBe(201);
    await contract("GET", SEGMENTS, `/v1/projects/${project}/segments`, { key: admin });
    const patched = await contract("PATCH", SEGMENT, segment, { key: admin, body: { match: "any" } });
    expect(patched.json.match).toBe("any");

    await contract("PUT", CONFIG, config, {
      key: admin,
      body: { enabled: true, default_variation: "control", off_variation: "control", rules: [{ operator: "in_segment", values: ["beta-testers"], variation: "friendly" }] },
    });
    const evaluated = await contract("POST", "/v1/evaluate", "/v1/evaluate", {
      key: client,
      body: { project, environment: "staging", flag: "checkout-copy", context: { key: "user-9", attributes: { plan: "beta" } } },
    });
    expect(evaluated.json).toMatchObject({ variation: "friendly", reason: "RULE_MATCH" });

    const inUse = await contract("DELETE", SEGMENT, segment, { key: admin });
    expect(inUse.json.error.code).toBe("segment_in_use");
    await contract("PUT", CONFIG, config, { key: admin, body: { enabled: false, default_variation: "control", off_variation: "control" } });
    const deleted = await contract("DELETE", SEGMENT, segment, { key: admin });
    expect(deleted.status).toBe(204);
    await contract("GET", SEGMENT, segment, { key: admin });
  });

  it("evaluates flags with the client key", async () => {
    const one = await contract("POST", "/v1/evaluate", "/v1/evaluate", {
      key: client,
      body: { project, environment: "production", flag: "checkout-copy", context: { key: "user-1", attributes: { plan: "pro" } } },
    });
    expect(one.json).toMatchObject({ variation: "friendly", reason: "RULE_MATCH" });

    const missing = await contract("POST", "/v1/evaluate", "/v1/evaluate", {
      key: client,
      body: { project, environment: "production", flag: "nope", context: { key: "user-1" }, default_value: "fallback" },
    });
    expect(missing.json).toMatchObject({ value: "fallback", reason: "FLAG_NOT_FOUND" });

    const batch = await contract("POST", "/v1/evaluate/batch", "/v1/evaluate/batch", {
      key: client,
      body: { project: "demo", environment: "production", context: { key: "user-2" } },
    });
    expect(batch.json.data.length).toBeGreaterThan(0);
  });

  it("manages webhooks and their deliveries", async () => {
    const HOOKS = "/v1/projects/{project}/webhooks";
    const base = `/v1/projects/${project}/webhooks`;
    const http = await contract("POST", HOOKS, base, { key: ops, body: { url: "http://example.com/hooks", events: ["flag.updated"] } });
    expect(http.json.error.code).toBe("invalid_webhook_url");

    // example.com won't accept the POST, so the delivery fails; that's fine here.
    const created = await contract("POST", HOOKS, base, {
      key: ops,
      body: { url: "https://example.com/konfeaturely-live-tests", events: ["flag.config.updated"], description: "Live tests" },
    });
    expect(created.json.secret).toMatch(/^whsec_/);
    hookId = created.json.id;

    await contract("GET", HOOKS, base, { key: ops });
    await contract("GET", `${HOOKS}/{webhook}`, `${base}/${hookId}`, { key: ops });
    await contract("PATCH", `${HOOKS}/{webhook}`, `${base}/${hookId}`, { key: ops, body: { description: "Live test hook" } });
    const test = await contract("POST", `${HOOKS}/{webhook}/test`, `${base}/${hookId}/test`, { key: ops });
    expect(test.status).toBe(202);

    const deliveries = await contract("GET", `${HOOKS}/{webhook}/deliveries`, `${base}/${hookId}/deliveries`, { key: ops });
    const delivery = deliveries.json.data.find((d: { id: string }) => d.id === test.json.id);
    expect(delivery).toBeDefined();
    const retry = await contract("POST", `${HOOKS}/{webhook}/deliveries/{delivery}/retry`, `${base}/${hookId}/deliveries/${delivery.id}/retry`, { key: ops });
    expect(retry.status).toBe(202);
  });

  it("records the changes in the audit log", async () => {
    const EVENTS = "/v1/projects/{project}/events";
    const all = await contract("GET", EVENTS, `/v1/projects/${project}/events?flag=${flagId}`, { key: ops });
    const types = all.json.data.map((e: { type: string }) => e.type);
    expect(types).toContain("flag.created");
    expect(types).toContain("flag.archived");
    expect(types).toContain("flag.config.updated");
    expect(types).not.toContain("webhook.test");
    const configs = await contract("GET", EVENTS, `/v1/projects/${project}/events?type=flag.config.updated`, { key: ops });
    expect(configs.json.data.every((e: { environment_id: string | null }) => e.environment_id)).toBe(true);
  });

  it("manages the organization, roles, and protection", async () => {
    const editor = (await contract("POST", "/v1/api-keys", "/v1/api-keys", { key: admin, body: { type: "server", role: "editor" } })).json.secret;
    const viewer = (await contract("POST", "/v1/api-keys", "/v1/api-keys", { key: admin, body: { type: "server", role: "viewer" } })).json.secret;

    const org = await contract("GET", "/v1/organization", "/v1/organization", { key: viewer });
    expect(org.json.claimed).toBe(false);
    const renamed = await contract("PATCH", "/v1/organization", "/v1/organization", { key: admin, body: { name: "Live tests" } });
    expect(renamed.json.name).toBe("Live tests");
    const denied = await contract("PATCH", "/v1/organization", "/v1/organization", { key: viewer, body: { name: "Nope" } });
    expect(denied.json.error.code).toBe("insufficient_role");

    const members = await contract("GET", "/v1/members", "/v1/members", { key: viewer });
    expect(members.json.data).toEqual([]);
    expect((await contract("GET", "/v1/members/{member}", "/v1/members/mem_nope", { key: viewer })).status).toBe(404);
    const invite = await contract("POST", "/v1/invitations", "/v1/invitations", { key: admin, body: { email: "live@example.com", role: "viewer" } });
    expect(invite.json.error.code).toBe("organization_not_claimed");
    expect((await contract("GET", "/v1/invitations", "/v1/invitations", { key: admin })).json.data).toEqual([]);
    expect((await contract("DELETE", "/v1/invitations/{invitation}", "/v1/invitations/inv_nope", { key: admin })).status).toBe(404);

    const PROTECT = "/v1/projects/{project}/environments/{environment}/protection";
    const prot = await contract("PUT", PROTECT, "/v1/projects/demo/environments/production/protection", {
      key: admin,
      body: { enabled: true, allowed_roles: ["admin"] },
    });
    expect(prot.json.protection.enabled).toBe(true);
    const TOGGLE = "/v1/projects/{project}/flags/{flag}/environments/{environment}/toggle";
    const blocked = await contract("POST", TOGGLE, "/v1/projects/demo/flags/dark-mode/environments/production/toggle", { key: editor });
    expect(blocked.json.error.code).toBe("environment_protected");

    const log = await contract("GET", "/v1/audit-log", "/v1/audit-log", { key: viewer });
    const types = log.json.data.map((e: { type: string }) => e.type);
    expect(types).toContain("organization.updated");
    expect(types).toContain("environment.protection.updated");
    expect(types).toContain("api_key.created");
  });

  it("serves the sign-in page and the auth routes", async () => {
    const page = await fetch(`${BASE_URL}/sign-in`);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("Sign in to KonFeaturely");
    const session = await fetch(`${BASE_URL}/api/auth/get-session`);
    expect(session.status).toBe(200);
    expect(await session.json()).toBeNull();
    const dashboard = await fetch(`${BASE_URL}/app`, { redirect: "manual" });
    expect(dashboard.status).toBe(307);
    expect(dashboard.headers.get("location")).toContain("/sign-in");
  });

  it("cleans up", async () => {
    const hook = await contract("DELETE", "/v1/projects/{project}/webhooks/{webhook}", `/v1/projects/${project}/webhooks/${hookId}`, { key: ops });
    expect(hook.status).toBe(204);
    const deleted = await contract("DELETE", "/v1/projects/{project}", `/v1/projects/${project}`, { key: ops });
    expect(deleted.status).toBe(204);
    const gone = await call("GET", `/v1/projects/${project}`, { key: ops });
    expect(gone.status).toBe(404);
  });
});
