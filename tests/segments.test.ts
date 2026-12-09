import { describe, expect, it } from "vitest";
import { call, contract, newSandbox } from "./helpers";

const SEGMENTS = "/v1/projects/{project}/segments";
const SEGMENT = "/v1/projects/{project}/segments/{segment}";
const CONFIG = "/v1/projects/{project}/flags/{flag}/environments/{environment}";
const PROTECTION = "/v1/projects/{project}/environments/{environment}/protection";
const EVENTS = "/v1/projects/{project}/events";

type Sandbox = Awaited<ReturnType<typeof newSandbox>>;

const beta = {
  key: "qa-team",
  name: "QA team",
  description: "People who opted in to early features.",
  included: ["user-1", "user-2"],
  excluded: ["user-9"],
  match: "any",
  conditions: [
    { attribute: "plan", operator: "in", values: ["beta"] },
    { attribute: "email", operator: "ends_with", values: ["@konfeaturely.dev"] },
  ],
};

async function createBeta(s: Sandbox) {
  return contract("POST", SEGMENTS, "/v1/projects/demo/segments", { key: s.server, body: beta });
}

async function keyWithRole(s: Sandbox, role: "admin" | "editor" | "viewer") {
  const { json } = await call("POST", "/v1/api-keys", { key: s.server, body: { type: "server", role } });
  return json.secret as string;
}

/** Turns dark-mode on in an environment, serving "on" to the segment and "off" to everyone else. */
async function targetSegment(s: Sandbox, env: string, operator = "in_segment", values: unknown[] = ["qa-team"]) {
  return contract("PUT", CONFIG, `/v1/projects/demo/flags/dark-mode/environments/${env}`, {
    key: s.server,
    body: {
      enabled: true,
      default_variation: "off",
      off_variation: "off",
      rules: [{ description: "Beta", operator, values, variation: "on" }],
    },
  });
}

async function darkMode(s: Sandbox, env: string, contextKey: string, attributes: Record<string, unknown> = {}) {
  const { json } = await contract("POST", "/v1/evaluate", "/v1/evaluate", {
    key: s.client,
    body: { project: "demo", environment: env, flag: "dark-mode", context: { key: contextKey, attributes } },
  });
  return json;
}

describe("segments", () => {
  it("creates, gets, lists, and updates a segment", async () => {
    const s = await newSandbox();
    const created = await createBeta(s);
    expect(created.status).toBe(201);
    expect(created.json).toMatchObject({ ...beta, id: expect.stringMatching(/^seg_/), project_id: s.project.id });

    const minimal = await contract("POST", SEGMENTS, "/v1/projects/demo/segments", {
      key: s.server,
      body: { key: "partners", name: "Partners" },
    });
    expect(minimal.json).toMatchObject({ description: null, included: [], excluded: [], match: "all", conditions: [] });

    const byKey = await contract("GET", SEGMENT, "/v1/projects/demo/segments/qa-team", { key: s.server });
    const byId = await call("GET", `/v1/projects/demo/segments/${created.json.id}`, { key: s.server });
    expect(byId.json).toEqual(byKey.json);

    const list = await contract("GET", SEGMENTS, "/v1/projects/demo/segments?q=qa", { key: s.server });
    expect(list.json.data.map((x: { key: string }) => x.key)).toEqual(["qa-team"]);

    const updated = await contract("PATCH", SEGMENT, "/v1/projects/demo/segments/qa-team", {
      key: s.server,
      body: { included: ["user-1", "user-2", "user-3", "user-3"], match: "all" },
    });
    expect(updated.json).toMatchObject({ included: ["user-1", "user-2", "user-3"], match: "all", name: "QA team" });
  });

  it("documents its errors", async () => {
    const s = await newSandbox();
    await createBeta(s);
    const dupe = await createBeta(s);
    expect(dupe.status).toBe(409);
    expect(dupe.json.error).toMatchObject({ code: "key_already_exists", param: "key" });

    const missing = await contract("GET", SEGMENT, "/v1/projects/demo/segments/nope", { key: s.server });
    expect(missing.json.error).toMatchObject({ code: "resource_not_found", param: "segment" });

    const badOperator = await contract("POST", SEGMENTS, "/v1/projects/demo/segments", {
      key: s.server,
      body: { key: "x", name: "X", conditions: [{ attribute: "plan", operator: "in_segment", values: ["qa-team"] }] },
    });
    expect(badOperator.status).toBe(400);

    const viewer = await keyWithRole(s, "viewer");
    const forbidden = await contract("PATCH", SEGMENT, "/v1/projects/demo/segments/qa-team", { key: viewer, body: { name: "Nope" } });
    expect(forbidden.json.error.code).toBe("insufficient_role");
    const read = await contract("GET", SEGMENTS, "/v1/projects/demo/segments", { key: viewer });
    expect(read.status).toBe(200);

    const client = await contract("GET", SEGMENTS, "/v1/projects/demo/segments", { key: s.client });
    expect(client.status).toBe(403);
  });

  it("checks segment rules in flag configs", async () => {
    const s = await newSandbox();
    const unknown = await targetSegment(s, "production");
    expect(unknown.status).toBe(422);
    expect(unknown.json.error).toMatchObject({ code: "unknown_segment", param: "rules[0].values[0]" });

    await createBeta(s);
    const ok = await targetSegment(s, "production");
    expect(ok.status).toBe(200);
    expect(ok.json.rules[0]).toMatchObject({ attribute: null, operator: "in_segment", values: ["qa-team"] });

    const withAttribute = await contract("PUT", CONFIG, "/v1/projects/demo/flags/dark-mode/environments/production", {
      key: s.server,
      body: { enabled: true, default_variation: "off", off_variation: "off", rules: [{ attribute: "plan", operator: "in_segment", values: ["qa-team"], variation: "on" }] },
    });
    expect(withAttribute.json.error).toMatchObject({ code: "invalid_rule", param: "rules[0].attribute" });

    const noAttribute = await contract("PUT", CONFIG, "/v1/projects/demo/flags/dark-mode/environments/production", {
      key: s.server,
      body: { enabled: true, default_variation: "off", off_variation: "off", rules: [{ operator: "in", values: ["x"], variation: "on" }] },
    });
    expect(noAttribute.json.error).toMatchObject({ code: "invalid_rule", param: "rules[0].attribute" });
  });

  it("evaluates segment membership", async () => {
    const s = await newSandbox();
    await createBeta(s);
    await targetSegment(s, "production");

    expect(await darkMode(s, "production", "user-1")).toMatchObject({ variation: "on", reason: "RULE_MATCH" });
    expect(await darkMode(s, "production", "someone", { plan: "beta" })).toMatchObject({ variation: "on", reason: "RULE_MATCH" });
    expect(await darkMode(s, "production", "someone", { email: "a@konfeaturely.dev" })).toMatchObject({ variation: "on" });
    expect(await darkMode(s, "production", "user-9", { plan: "beta" })).toMatchObject({ variation: "off", reason: "DEFAULT" });
    expect(await darkMode(s, "production", "someone", { plan: "free" })).toMatchObject({ variation: "off", reason: "DEFAULT" });

    // A change to the segment applies right away.
    await contract("PATCH", SEGMENT, "/v1/projects/demo/segments/qa-team", { key: s.server, body: { excluded: [] } });
    expect(await darkMode(s, "production", "user-9", { plan: "beta" })).toMatchObject({ variation: "on" });

    const batch = await contract("POST", "/v1/evaluate/batch", "/v1/evaluate/batch", {
      key: s.client,
      body: { project: "demo", environment: "production", flags: ["dark-mode"], context: { key: "user-2" } },
    });
    expect(batch.json.data[0]).toMatchObject({ variation: "on", reason: "RULE_MATCH" });

    await targetSegment(s, "staging", "not_in_segment");
    expect(await darkMode(s, "staging", "user-1")).toMatchObject({ variation: "off", reason: "DEFAULT" });
    expect(await darkMode(s, "staging", "someone")).toMatchObject({ variation: "on", reason: "RULE_MATCH" });
  });

  it("won't delete a segment a rule uses", async () => {
    const s = await newSandbox();
    await createBeta(s);
    await targetSegment(s, "staging");
    const blocked = await contract("DELETE", SEGMENT, "/v1/projects/demo/segments/qa-team", { key: s.server });
    expect(blocked.status).toBe(409);
    expect(blocked.json.error.code).toBe("segment_in_use");
    expect(blocked.json.error.message).toContain('"staging"');

    await contract("PUT", CONFIG, "/v1/projects/demo/flags/dark-mode/environments/staging", {
      key: s.server,
      body: { enabled: false, default_variation: "off", off_variation: "off" },
    });
    const deleted = await contract("DELETE", SEGMENT, "/v1/projects/demo/segments/qa-team", { key: s.server });
    expect(deleted.status).toBe(204);
    const gone = await contract("GET", SEGMENT, "/v1/projects/demo/segments/qa-team", { key: s.server });
    expect(gone.status).toBe(404);
  });

  it("applies environment protection to segments that protected environments use", async () => {
    const s = await newSandbox();
    const editor = await keyWithRole(s, "editor");
    await createBeta(s);
    await contract("PUT", PROTECTION, "/v1/projects/demo/environments/production/protection", {
      key: s.server,
      body: { enabled: true, allowed_roles: ["admin"] },
    });

    // Not used in production yet, so an editor can change it.
    const free = await contract("PATCH", SEGMENT, "/v1/projects/demo/segments/qa-team", { key: editor, body: { name: "Beta" } });
    expect(free.status).toBe(200);

    await targetSegment(s, "production");
    const blocked = await contract("PATCH", SEGMENT, "/v1/projects/demo/segments/qa-team", { key: editor, body: { name: "Beta 2" } });
    expect(blocked.status).toBe(403);
    expect(blocked.json.error.code).toBe("environment_protected");

    const admin = await contract("PATCH", SEGMENT, "/v1/projects/demo/segments/qa-team", { key: s.server, body: { name: "Beta 2" } });
    expect(admin.status).toBe(200);
  });

  it("records segment events", async () => {
    const s = await newSandbox();
    await createBeta(s);
    await contract("PATCH", SEGMENT, "/v1/projects/demo/segments/qa-team", { key: s.server, body: { name: "Beta" } });
    // An update that changes nothing records nothing.
    await contract("PATCH", SEGMENT, "/v1/projects/demo/segments/qa-team", { key: s.server, body: { name: "Beta" } });
    await contract("DELETE", SEGMENT, "/v1/projects/demo/segments/qa-team", { key: s.server });
    const { json } = await contract("GET", EVENTS, "/v1/projects/demo/events", { key: s.server });
    const types = json.data.map((e: { type: string }) => e.type).filter((t: string) => t.startsWith("segment."));
    expect(types).toEqual(["segment.deleted", "segment.updated", "segment.created"]);
    const updated = json.data.find((e: { type: string }) => e.type === "segment.updated");
    expect(updated.diff).toEqual({ before: { name: "QA team" }, after: { name: "Beta" } });
  });

  it("seeds a demo segment that new-checkout targets", async () => {
    const s = await newSandbox();
    const seeded = await contract("GET", SEGMENT, "/v1/projects/demo/segments/beta-testers", { key: s.server });
    expect(seeded.json).toMatchObject({ included: ["beta-user-1", "beta-user-2"], match: "all", conditions: [{ attribute: "plan", operator: "in", values: ["beta"] }] });
    for (const env of ["staging", "production"]) {
      const { json } = await contract("POST", "/v1/evaluate", "/v1/evaluate", {
        key: s.client,
        body: { project: "demo", environment: env, flag: "new-checkout", context: { key: "someone", attributes: { plan: "beta" } } },
      });
      expect(json).toMatchObject({ variation: "on", reason: "RULE_MATCH" });
    }
    const inUse = await contract("DELETE", SEGMENT, "/v1/projects/demo/segments/beta-testers", { key: s.server });
    expect(inUse.json.error.code).toBe("segment_in_use");
  });

  it("deletes segments with their project", async () => {
    const s = await newSandbox();
    await call("POST", "/v1/projects", { key: s.server, body: { key: "temp", name: "Temp" } });
    await call("POST", "/v1/projects/temp/segments", { key: s.server, body: { key: "everyone", name: "Everyone" } });
    await call("DELETE", "/v1/projects/temp", { key: s.server });
    await call("POST", "/v1/projects", { key: s.server, body: { key: "temp", name: "Temp" } });
    const { json } = await contract("GET", SEGMENTS, "/v1/projects/temp/segments", { key: s.server });
    expect(json.data).toEqual([]);
  });
});
