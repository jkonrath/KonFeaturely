import { describe, expect, it } from "vitest";
import { call, contract, newSandbox } from "./helpers";

const FLAGS = "/v1/projects/{project}/flags";
const FLAG = "/v1/projects/{project}/flags/{flag}";
const CONFIG = "/v1/projects/{project}/flags/{flag}/environments/{environment}";

describe("flags", () => {
  it("creates a boolean flag with default variations, off everywhere", async () => {
    const s = await newSandbox();
    const { status, json } = await contract("POST", FLAGS, "/v1/projects/demo/flags", {
      key: s.server,
      body: { key: "beta-banner", name: "Beta banner", type: "boolean", tags: ["ui"] },
    });
    expect(status).toBe(201);
    expect(json.variations.map((v: { key: string }) => v.key)).toEqual(["on", "off"]);
    const config = await contract("GET", CONFIG, "/v1/projects/demo/flags/beta-banner/environments/production", { key: s.server });
    expect(config.json).toMatchObject({ enabled: false, default_variation: "on", off_variation: "off" });
  });

  it("creates a string flag with its own variations", async () => {
    const s = await newSandbox();
    const { json } = await contract("POST", FLAGS, "/v1/projects/demo/flags", {
      key: s.server,
      body: {
        key: "hero-text",
        name: "Hero text",
        type: "string",
        variations: [
          { key: "a", value: "Ship faster" },
          { key: "b", value: "Ship safer" },
        ],
      },
    });
    expect(json.variations[1]).toEqual({ key: "b", name: null, value: "Ship safer" });
  });

  it("checks variations against the flag type", async () => {
    const s = await newSandbox();
    const missing = await contract("POST", FLAGS, "/v1/projects/demo/flags", { key: s.server, body: { key: "x", name: "X", type: "number" } });
    expect(missing.json.error).toMatchObject({ code: "invalid_variations", param: "variations" });

    const wrongType = await contract("POST", FLAGS, "/v1/projects/demo/flags", {
      key: s.server,
      body: { key: "x", name: "X", type: "number", variations: [{ key: "a", value: 1 }, { key: "b", value: "2" }] },
    });
    expect(wrongType.json.error).toMatchObject({ code: "invalid_variations", param: "variations[1].value" });

    const dupe = await contract("POST", FLAGS, "/v1/projects/demo/flags", {
      key: s.server,
      body: { key: "x", name: "X", type: "number", variations: [{ key: "a", value: 1 }, { key: "a", value: 2 }] },
    });
    expect(dupe.json.error.code).toBe("invalid_variations");
  });

  it("rejects a duplicate key", async () => {
    const s = await newSandbox();
    const { json } = await contract("POST", FLAGS, "/v1/projects/demo/flags", { key: s.server, body: { key: "dark-mode", name: "Dark", type: "boolean" } });
    expect(json.error).toMatchObject({ code: "key_already_exists", param: "key" });
  });

  it("gets a flag by key or ID", async () => {
    const s = await newSandbox();
    const byKey = await contract("GET", FLAG, "/v1/projects/demo/flags/new-checkout", { key: s.server });
    const byId = await call("GET", `/v1/projects/${s.project.id}/flags/${byKey.json.id}`, { key: s.server });
    expect(byId.json).toEqual(byKey.json);
    const missing = await contract("GET", FLAG, "/v1/projects/demo/flags/nope", { key: s.server });
    expect(missing.json.error.param).toBe("flag");
  });

  it("updates a flag's details", async () => {
    const s = await newSandbox();
    const { json } = await contract("PATCH", FLAG, "/v1/projects/demo/flags/new-checkout", {
      key: s.server,
      body: { description: null, tags: ["checkout"] },
    });
    expect(json).toMatchObject({ name: "New checkout", description: null, tags: ["checkout"] });
  });

  it("won't remove a variation that a config uses", async () => {
    const s = await newSandbox();
    const { json } = await contract("PATCH", FLAG, "/v1/projects/demo/flags/banner-text", {
      key: s.server,
      body: { variations: [{ key: "default", value: "Hello" }, { key: "spring", value: "Spring sale" }] },
    });
    expect(json.error).toMatchObject({ code: "variation_in_use", param: "variations" });
  });

  it("can replace variations that aren't in use", async () => {
    const s = await newSandbox();
    const { json } = await contract("PATCH", FLAG, "/v1/projects/demo/flags/banner-text", {
      key: s.server,
      body: {
        variations: [
          { key: "holiday", value: "Free shipping" },
          { key: "default", value: "Hello" },
          { key: "spring", value: "Spring sale" },
        ],
      },
    });
    expect(json.variations).toHaveLength(3);
  });

  it("archives and unarchives", async () => {
    const s = await newSandbox();
    const archived = await contract("POST", "/v1/projects/{project}/flags/{flag}/archive", "/v1/projects/demo/flags/dark-mode/archive", { key: s.server });
    expect(archived.json).toMatchObject({ archived: true });
    expect(archived.json.archived_at).not.toBeNull();

    const active = await call("GET", "/v1/projects/demo/flags", { key: s.server });
    expect(active.json.data.map((f: { key: string }) => f.key)).not.toContain("dark-mode");
    const archivedList = await contract("GET", FLAGS, "/v1/projects/demo/flags?archived=true", { key: s.server });
    expect(archivedList.json.data.map((f: { key: string }) => f.key)).toEqual(["dark-mode"]);

    const restored = await contract("POST", "/v1/projects/{project}/flags/{flag}/unarchive", "/v1/projects/demo/flags/dark-mode/unarchive", {
      key: s.server,
    });
    expect(restored.json).toMatchObject({ archived: false, archived_at: null });
  });

  it("filters by tag, search, and update time", async () => {
    const s = await newSandbox();
    const tagged = await contract("GET", FLAGS, "/v1/projects/demo/flags?tag=checkout", { key: s.server });
    expect(tagged.json.data.map((f: { key: string }) => f.key)).toEqual(["new-checkout"]);

    const searched = await call("GET", "/v1/projects/demo/flags?q=Upload", { key: s.server });
    expect(searched.json.data.map((f: { key: string }) => f.key)).toEqual(["max-upload-mb"]);

    const before = new Date(Date.now() - 1000).toISOString();
    await new Promise((r) => setTimeout(r, 5));
    await call("PATCH", "/v1/projects/demo/flags/dark-mode", { key: s.server, body: { name: "Dark theme" } });
    const all = await call("GET", `/v1/projects/demo/flags?updated_after=${encodeURIComponent(before)}`, { key: s.server });
    expect(all.json.data).toHaveLength(4);
    const future = await call("GET", `/v1/projects/demo/flags?updated_after=${encodeURIComponent(new Date(Date.now() + 60_000).toISOString())}`, {
      key: s.server,
    });
    expect(future.json.data).toEqual([]);

    const badDate = await contract("GET", FLAGS, "/v1/projects/demo/flags?updated_after=yesterday", { key: s.server });
    expect(badDate.json.error.param).toBe("updated_after");
  });
});

describe("flag configs", () => {
  const body = {
    enabled: true,
    default_variation: "off",
    off_variation: "off",
    rules: [{ description: "Beta testers", attribute: "beta", operator: "in", values: [true], variation: "on" }],
    rollout: { weights: [{ variation: "on", weight: 25 }, { variation: "off", weight: 75 }] },
  };

  it("replaces a config and assigns rule IDs", async () => {
    const s = await newSandbox();
    const { json } = await contract("PUT", CONFIG, "/v1/projects/demo/flags/dark-mode/environments/staging", { key: s.server, body });
    expect(json.rules[0].id).toMatch(/^rule_/);
    expect(json.rollout).toEqual({ bucket_by: "key", weights: body.rollout.weights });

    // Sending the rule back with its ID keeps the ID.
    const again = await call("PUT", "/v1/projects/demo/flags/dark-mode/environments/staging", {
      key: s.server,
      body: { ...body, rules: [{ ...body.rules[0], id: json.rules[0].id }], rollout: null },
    });
    expect(again.json.rules[0].id).toBe(json.rules[0].id);
    expect(again.json.rollout).toBeNull();
  });

  it("rejects configs that don't fit the flag", async () => {
    const s = await newSandbox();
    const put = (b: unknown) => contract("PUT", CONFIG, "/v1/projects/demo/flags/dark-mode/environments/staging", { key: s.server, body: b });

    expect((await put({ ...body, default_variation: "maybe" })).json.error).toMatchObject({ code: "unknown_variation", param: "default_variation" });
    expect((await put({ ...body, rollout: { weights: [{ variation: "on", weight: 90 }] } })).json.error).toMatchObject({
      code: "invalid_rollout_weights",
      param: "rollout.weights",
    });
    expect((await put({ ...body, rules: [{ ...body.rules[0], variation: null }] })).json.error).toMatchObject({ code: "invalid_rule", param: "rules[0]" });
    expect((await put({ ...body, rules: [{ ...body.rules[0], operator: "regex" }] })).json.error).toMatchObject({
      code: "invalid_parameter",
      param: "rules.0.operator",
    });
    expect((await put({ enabled: true })).json.error).toMatchObject({ code: "missing_parameter", param: "default_variation" });
  });

  it("toggles a flag on and off", async () => {
    const s = await newSandbox();
    const path = "/v1/projects/demo/flags/dark-mode/environments/production/toggle";
    const spec = `${CONFIG}/toggle`;
    const flipped = await contract("POST", spec, path, { key: s.server });
    expect(flipped.json.enabled).toBe(true);
    const flippedBack = await contract("POST", spec, path, { key: s.server });
    expect(flippedBack.json.enabled).toBe(false);
    const explicit = await contract("POST", spec, path, { key: s.server, body: { enabled: false } });
    expect(explicit.json.enabled).toBe(false);
  });

  it("treats an empty JSON body on toggle as no body", async () => {
    const s = await newSandbox();
    const path = "/v1/projects/demo/flags/dark-mode/environments/production/toggle";
    // What many SDKs send: the JSON content type with nothing after it.
    const empty = await contract("POST", `${CONFIG}/toggle`, path, { key: s.server, headers: { "Content-Type": "application/json" } });
    expect(empty.json.enabled).toBe(true);
    const blank = await contract("POST", `${CONFIG}/toggle`, path, { key: s.server, body: "  " });
    expect(blank.json.enabled).toBe(false);
    const broken = await contract("POST", `${CONFIG}/toggle`, path, { key: s.server, body: "{" });
    expect(broken.json.error.code).toBe("invalid_json");
  });

  it("returns 404 for an unknown environment", async () => {
    const s = await newSandbox();
    const { json } = await contract("GET", CONFIG, "/v1/projects/demo/flags/dark-mode/environments/prod", { key: s.server });
    expect(json.error).toMatchObject({ code: "resource_not_found", param: "environment" });
  });
});
