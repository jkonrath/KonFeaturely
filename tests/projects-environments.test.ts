import { describe, expect, it } from "vitest";
import { call, contract, newSandbox } from "./helpers";

describe("projects", () => {
  it("creates, reads, renames, and deletes a project", async () => {
    const s = await newSandbox();
    const created = await contract("POST", "/v1/projects", "/v1/projects", { key: s.server, body: { key: "mobile-app", name: "Mobile app" } });
    expect(created.status).toBe(201);

    const byKey = await contract("GET", "/v1/projects/{project}", "/v1/projects/mobile-app", { key: s.server });
    const byId = await call("GET", `/v1/projects/${created.json.id}`, { key: s.server });
    expect(byId.json).toEqual(byKey.json);

    const envs = await call("GET", "/v1/projects/mobile-app/environments", { key: s.server });
    expect(envs.json.data.map((e: { key: string }) => e.key)).toEqual(["development", "staging", "production"]);

    const renamed = await contract("PATCH", "/v1/projects/{project}", "/v1/projects/mobile-app", { key: s.server, body: { name: "Mobile" } });
    expect(renamed.json.name).toBe("Mobile");

    const deleted = await contract("DELETE", "/v1/projects/{project}", "/v1/projects/mobile-app", { key: s.server });
    expect(deleted.status).toBe(204);
    const gone = await contract("GET", "/v1/projects/{project}", "/v1/projects/mobile-app", { key: s.server });
    expect(gone.json.error).toMatchObject({ code: "resource_not_found", param: "project" });
  });

  it("rejects a duplicate key", async () => {
    const s = await newSandbox();
    const { json } = await contract("POST", "/v1/projects", "/v1/projects", { key: s.server, body: { key: "demo", name: "Again" } });
    expect(json.error).toMatchObject({ code: "key_already_exists", param: "key" });
  });

  it("rejects a key that isn't lowercase", async () => {
    const s = await newSandbox();
    const { json } = await contract("POST", "/v1/projects", "/v1/projects", { key: s.server, body: { key: "Mobile_App", name: "x" } });
    expect(json.error).toMatchObject({ code: "invalid_parameter", param: "key" });
  });

  it("paginates and searches", async () => {
    const s = await newSandbox();
    for (const key of ["alpha", "beta", "gamma"]) {
      await call("POST", "/v1/projects", { key: s.server, body: { key, name: key.toUpperCase() } });
    }
    const first = await contract("GET", "/v1/projects", "/v1/projects?limit=2", { key: s.server });
    expect(first.json.data.map((p: { key: string }) => p.key)).toEqual(["gamma", "beta"]);
    expect(first.json.has_more).toBe(true);

    const second = await call("GET", `/v1/projects?limit=2&cursor=${first.json.next_cursor}`, { key: s.server });
    expect(second.json.data.map((p: { key: string }) => p.key)).toEqual(["alpha", "demo"]);
    expect(second.json).toMatchObject({ has_more: false, next_cursor: null });

    const search = await call("GET", "/v1/projects?q=ETA", { key: s.server });
    expect(search.json.data.map((p: { key: string }) => p.key)).toEqual(["beta"]);

    const tooMany = await contract("GET", "/v1/projects", "/v1/projects?limit=500", { key: s.server });
    expect(tooMany.json.error).toMatchObject({ code: "invalid_parameter", param: "limit" });

    const badCursor = await contract("GET", "/v1/projects", "/v1/projects?cursor=nope", { key: s.server });
    expect(badCursor.json.error.param).toBe("cursor");
  });
});

describe("environments", () => {
  it("creates an environment with a config for every flag", async () => {
    const s = await newSandbox();
    const created = await contract("POST", "/v1/projects/{project}/environments", "/v1/projects/demo/environments", {
      key: s.server,
      body: { key: "qa", name: "QA" },
    });
    expect(created.status).toBe(201);
    const config = await call("GET", "/v1/projects/demo/flags/banner-text/environments/qa", { key: s.server });
    expect(config.json).toMatchObject({ enabled: false, default_variation: "holiday", off_variation: "default", rules: [], rollout: null });
  });

  it("reads, renames, and deletes an environment", async () => {
    const s = await newSandbox();
    const env = await contract("GET", "/v1/projects/{project}/environments/{environment}", "/v1/projects/demo/environments/staging", { key: s.server });
    const renamed = await contract("PATCH", "/v1/projects/{project}/environments/{environment}", `/v1/projects/demo/environments/${env.json.id}`, {
      key: s.server,
      body: { name: "Pre-prod" },
    });
    expect(renamed.json).toMatchObject({ key: "staging", name: "Pre-prod" });

    const deleted = await contract("DELETE", "/v1/projects/{project}/environments/{environment}", "/v1/projects/demo/environments/staging", { key: s.server });
    expect(deleted.status).toBe(204);
    const config = await call("GET", "/v1/projects/demo/flags/dark-mode/environments/staging", { key: s.server });
    expect(config.status).toBe(404);
  });

  it("rejects a duplicate key", async () => {
    const s = await newSandbox();
    const { json } = await contract("POST", "/v1/projects/{project}/environments", "/v1/projects/demo/environments", {
      key: s.server,
      body: { key: "production", name: "Prod" },
    });
    expect(json.error.code).toBe("key_already_exists");
  });

  it("won't delete the last environment", async () => {
    const s = await newSandbox();
    await call("DELETE", "/v1/projects/demo/environments/development", { key: s.server });
    await call("DELETE", "/v1/projects/demo/environments/staging", { key: s.server });
    const { json } = await contract("DELETE", "/v1/projects/{project}/environments/{environment}", "/v1/projects/demo/environments/production", {
      key: s.server,
    });
    expect(json.error.code).toBe("last_environment");
  });

  it("lists environments oldest first", async () => {
    const s = await newSandbox();
    const { json } = await contract("GET", "/v1/projects/{project}/environments", "/v1/projects/demo/environments?limit=2", { key: s.server });
    expect(json.data.map((e: { key: string }) => e.key)).toEqual(["development", "staging"]);
    expect(json.has_more).toBe(true);
  });
});
