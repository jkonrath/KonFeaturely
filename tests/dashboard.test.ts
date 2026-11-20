import { describe, expect, it } from "vitest";
import { app } from "@/api/app";
import { newId } from "@/api/ids";
import { getDb } from "@/db/client";
import { members, users, type Role } from "@/db/schema";
import { callApi } from "@/dashboard/api";
import { memberAuth } from "@/dashboard/context";
import type { Environment, FlagConfig, List } from "@/dashboard/types";
import { call, newSandbox } from "./helpers";
import { checkResponse } from "./spec";

// The dashboard calls the API in process as a signed-in member
// (src/dashboard/api.ts). These tests cover that path: the member's role is
// enforced, changes are recorded with the person as the actor, and nothing
// from the network can borrow it.

async function orgWithMember(role: Role) {
  const s = await newSandbox();
  const org = await call("GET", "/v1/organization", { key: s.server });
  const now = new Date();
  const user = { id: newId("usr"), name: `Pat ${role}`, email: `${newId("u").toLowerCase()}@acme.example`, emailVerified: true, image: null, createdAt: now, updatedAt: now };
  const member = { id: newId("mem"), sandboxId: org.json.id as string, userId: user.id, role, createdAt: now, updatedAt: now };
  await getDb().batch([getDb().insert(users).values(user), getDb().insert(members).values(member)]);
  return { ...s, orgId: org.json.id as string, user, auth: memberAuth(user, member) };
}

const configPath = (project: string, env: string) => `/v1/projects/${project}/flags/new-checkout/environments/${env}`;

describe("dashboard calls to the API", () => {
  it("reads as the member and returns responses that match the spec", async () => {
    const o = await orgWithMember("viewer");
    const res = await app.request(`/v1/projects/${o.project.key}/environments`, {}, { dashboardAuth: o.auth });
    expect(res.status).toBe(200);
    expect(await checkResponse("/v1/projects/{project}/environments", "GET", res.clone())).toEqual([]);
    const body = (await res.json()) as List<Environment>;
    expect(body.data.map((e) => e.key)).toEqual(["development", "staging", "production"]);
    // Dashboard calls aren't rate limited.
    expect(res.headers.get("X-RateLimit-Limit")).toBeNull();
  });

  it("records changes with the person as the actor", async () => {
    const o = await orgWithMember("editor");
    const toggled = await callApi<FlagConfig>(o.auth, "POST", `${configPath(o.project.key, "development")}/toggle`, {});
    expect(toggled.ok).toBe(true);

    const log = await call("GET", "/v1/audit-log?type=flag.config.updated", { key: o.server });
    expect(log.json.data[0].actor).toEqual({ type: "user", id: o.user.id, name: o.user.name });
    expect(log.json.data[0].actor_key_id).toBeNull();
  });

  it("enforces the member's role, with a message meant for a person", async () => {
    const o = await orgWithMember("viewer");
    const result = await callApi(o.auth, "POST", `${configPath(o.project.key, "development")}/toggle`, {});
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.status).toBe(403);
    expect(result.error.code).toBe("insufficient_role");
    expect(result.error.message).toMatch(/^Your role in this organization/);
  });

  it("lets owners change protected environments that their role list leaves out", async () => {
    const owner = await orgWithMember("owner");
    const protect = await callApi(owner.auth, "PUT", `/v1/projects/${owner.project.key}/environments/production/protection`, { enabled: true, allowed_roles: [] });
    expect(protect.ok).toBe(true);
    const byOwner = await callApi(owner.auth, "POST", `${configPath(owner.project.key, "production")}/toggle`, {});
    expect(byOwner.ok).toBe(true);

    // An admin key in the same organization is turned away.
    const byKey = await call("POST", `${configPath(owner.project.key, "production")}/toggle`, { key: owner.server, body: {} });
    expect(byKey.status).toBe(403);
    expect(byKey.json.error.code).toBe("environment_protected");
  });

  it("lets owners make owners, and never leaves an organization without one", async () => {
    const o = await orgWithMember("owner");
    const self = `/v1/members/${o.auth.keyId}`;
    const demote = await app.request(self, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ role: "admin" }) }, { dashboardAuth: o.auth });
    expect(demote.status).toBe(409);
    expect(await checkResponse("/v1/members/{member}", "PATCH", demote.clone())).toEqual([]);
    expect(((await demote.json()) as { error: { code: string } }).error.code).toBe("last_owner");
    const leave = await callApi(o.auth, "DELETE", self);
    expect(leave.ok || leave.error.code).toBe("last_owner");

    // Add a second person, promote them, and then the first owner can step down.
    const now = new Date();
    const user = { id: newId("usr"), name: "Sam", email: `${newId("u").toLowerCase()}@acme.example`, emailVerified: true, image: null, createdAt: now, updatedAt: now };
    const member = { id: newId("mem"), sandboxId: o.orgId, userId: user.id, role: "editor" as const, createdAt: now, updatedAt: now };
    await getDb().batch([getDb().insert(users).values(user), getDb().insert(members).values(member)]);
    const promote = await app.request(`/v1/members/${member.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ role: "owner" }) }, { dashboardAuth: o.auth });
    expect(promote.status).toBe(200);
    expect(await checkResponse("/v1/members/{member}", "PATCH", promote.clone())).toEqual([]);
    expect((await callApi(o.auth, "PATCH", self, { role: "admin" })).ok).toBe(true);

    // An admin member still can't make owners.
    const admin = await orgWithMember("admin");
    const tryOwner = await callApi(admin.auth, "PATCH", `/v1/members/${admin.auth.keyId}`, { role: "owner" });
    expect(tryOwner.ok || tryOwner.error.code).toBe("insufficient_role");
  });

  it("keeps members inside their own organization", async () => {
    const a = await orgWithMember("owner");
    const b = await newSandbox();
    const other = await callApi(a.auth, "GET", `/v1/projects/${b.project.id}`);
    expect(other.ok).toBe(false);
    if (!other.ok) expect(other.status).toBe(404);
  });

  it("can't be reached from the network", async () => {
    // The Next.js route hands requests to the app with no env, so there's no
    // way for a request to carry dashboard auth. Without a key it's rejected.
    const { GET } = await import("../app/v1/[[...route]]/route");
    const res = await GET(new Request("http://localhost/v1/projects"));
    expect(res.status).toBe(401);
  });
});
