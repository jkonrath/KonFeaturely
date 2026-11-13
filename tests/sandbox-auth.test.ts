import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { getDb } from "@/db/client";
import { sandboxes } from "@/db/schema";
import { call, contract, newSandbox } from "./helpers";

describe("POST /v1/sandbox", () => {
  it("creates a sandbox with keys and a seeded demo project", async () => {
    const { json } = await contract("POST", "/v1/sandbox", "/v1/sandbox");
    expect(json.server_key.secret).toMatch(/^kf_sk_/);
    expect(json.client_key.secret).toMatch(/^kf_ck_/);
    expect(json.server_key.prefix).toBe(json.server_key.secret.slice(0, 10));
    expect(json.project.key).toBe("demo");
    const days = (Date.parse(json.sandbox.expires_at) - Date.parse(json.sandbox.created_at)) / 86_400_000;
    expect(days).toBe(7);
  });

  it("seeds three environments and four flags", async () => {
    const s = await newSandbox();
    const envs = await call("GET", "/v1/projects/demo/environments", { key: s.server });
    expect(envs.json.data.map((e: { key: string }) => e.key)).toEqual(["development", "staging", "production"]);
    const flags = await call("GET", "/v1/projects/demo/flags", { key: s.server });
    expect(flags.json.data.map((f: { key: string }) => f.key).sort()).toEqual(["banner-text", "dark-mode", "max-upload-mb", "new-checkout"]);
    const prod = await contract(
      "GET",
      "/v1/projects/{project}/flags/{flag}/environments/{environment}",
      "/v1/projects/demo/flags/new-checkout/environments/production",
      { key: s.server },
    );
    expect(prod.json.enabled).toBe(true);
    expect(prod.json.rules[0].operator).toBe("ends_with");
    expect(prod.json.rollout.weights).toHaveLength(2);
  });
});

describe("GET /v1/sandbox", () => {
  it("returns the key's sandbox", async () => {
    const s = await newSandbox();
    const { json } = await contract("GET", "/v1/sandbox", "/v1/sandbox", { key: s.server });
    expect(json.id).toMatch(/^sbx_/);
  });
});

describe("authentication", () => {
  it("rejects a missing key", async () => {
    const { json } = await contract("GET", "/v1/projects", "/v1/projects");
    expect(json.error.code).toBe("missing_api_key");
  });

  it("rejects an unknown key", async () => {
    const { json } = await contract("GET", "/v1/projects", "/v1/projects", { key: "kf_sk_nope" });
    expect(json.error.code).toBe("invalid_api_key");
  });

  it("rejects a malformed Authorization header", async () => {
    const { json } = await call("GET", "/v1/projects", { headers: { Authorization: "Basic abc" } });
    expect(json.error.code).toBe("invalid_api_key");
  });

  it("allows client keys to evaluate only", async () => {
    const s = await newSandbox();
    const { json } = await contract("GET", "/v1/projects", "/v1/projects", { key: s.client });
    expect(json.error.code).toBe("client_key_not_allowed");
  });

  it("rejects keys from an expired sandbox", async () => {
    const s = await newSandbox();
    const { json: sandbox } = await call("GET", "/v1/sandbox", { key: s.server });
    await getDb().update(sandboxes).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(sandboxes.id, sandbox.id));
    const { json } = await contract("GET", "/v1/projects", "/v1/projects", { key: s.server });
    expect(json.error.code).toBe("sandbox_expired");
  });

  it("keeps sandboxes apart", async () => {
    const a = await newSandbox();
    const b = await newSandbox();
    const { json } = await contract("GET", "/v1/projects/{project}", `/v1/projects/${a.project.id}`, { key: b.server });
    expect(json.error.code).toBe("resource_not_found");
  });
});

describe("API keys", () => {
  it("lists, creates, and revokes keys", async () => {
    const s = await newSandbox();
    const list = await contract("GET", "/v1/api-keys", "/v1/api-keys", { key: s.server });
    expect(list.json.data).toHaveLength(2);
    expect(JSON.stringify(list.json)).not.toContain("kf_sk_" + "x".repeat(0) + s.server.slice(6));

    const created = await contract("POST", "/v1/api-keys", "/v1/api-keys", { key: s.server, body: { type: "client", name: "Web app" } });
    expect(created.status).toBe(201);
    expect(created.json.secret).toMatch(/^kf_ck_/);

    const revoked = await contract("DELETE", "/v1/api-keys/{api_key}", `/v1/api-keys/${created.json.id}`, { key: s.server });
    expect(revoked.json.revoked_at).not.toBeNull();

    const again = await call("DELETE", `/v1/api-keys/${created.json.id}`, { key: s.server });
    expect(again.json.revoked_at).toBe(revoked.json.revoked_at);
  });

  it("stops accepting a revoked key", async () => {
    const s = await newSandbox();
    const second = await call("POST", "/v1/api-keys", { key: s.server, body: { type: "server" } });
    await call("DELETE", `/v1/api-keys/${s.serverKeyId}`, { key: second.json.secret });
    const { json } = await contract("GET", "/v1/projects", "/v1/projects", { key: s.server });
    expect(json.error.code).toBe("revoked_api_key");
  });

  it("won't revoke the last active server key", async () => {
    const s = await newSandbox();
    const { json } = await contract("DELETE", "/v1/api-keys/{api_key}", `/v1/api-keys/${s.serverKeyId}`, { key: s.server });
    expect(json.error.code).toBe("last_server_key");
  });

  it("validates the request body", async () => {
    const s = await newSandbox();
    const missing = await contract("POST", "/v1/api-keys", "/v1/api-keys", { key: s.server, body: {} });
    expect(missing.json.error).toMatchObject({ code: "missing_parameter", param: "type" });
    const wrong = await contract("POST", "/v1/api-keys", "/v1/api-keys", { key: s.server, body: { type: "admin" } });
    expect(wrong.json.error).toMatchObject({ code: "invalid_parameter", param: "type" });
    const extra = await call("POST", "/v1/api-keys", { key: s.server, body: { type: "client", scope: "all" } });
    expect(extra.status).toBe(400);
    const badJson = await contract("POST", "/v1/api-keys", "/v1/api-keys", { key: s.server, body: "{nope" });
    expect(badJson.json.error.code).toBe("invalid_json");
  });

  it("returns 404 for an unknown key ID", async () => {
    const s = await newSandbox();
    const { json } = await contract("DELETE", "/v1/api-keys/{api_key}", "/v1/api-keys/key_nope", { key: s.server });
    expect(json.error.param).toBe("api_key");
  });
});
