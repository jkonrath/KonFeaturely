import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { getDb } from "@/db/client";
import { apiKeys, invitations, members, sandboxes, users } from "@/db/schema";
import { newId } from "@/api/ids";
import { call, contract, newSandbox } from "./helpers";

const ORG = "/v1/organization";
const KEYS = "/v1/api-keys";
const MEMBERS = "/v1/members";
const MEMBER = "/v1/members/{member}";
const INVITES = "/v1/invitations";
const INVITE = "/v1/invitations/{invitation}";
const PROTECTION = "/v1/projects/{project}/environments/{environment}/protection";
const ENV = "/v1/projects/{project}/environments/{environment}";
const TOGGLE = "/v1/projects/{project}/flags/{flag}/environments/{environment}/toggle";
const AUDIT = "/v1/audit-log";

type Sandbox = Awaited<ReturnType<typeof newSandbox>>;

async function keyWithRole(s: Sandbox, role: "admin" | "editor" | "viewer") {
  const { json } = await contract("POST", KEYS, KEYS, { key: s.server, body: { type: "server", role, name: `${role} key` } });
  return json.secret as string;
}

async function sandboxId(s: Sandbox) {
  return (await call("GET", "/v1/sandbox", { key: s.server })).json.id as string;
}

/** Claims the sandbox the way sign-up will, with an owner. */
async function claim(s: Sandbox) {
  const id = await sandboxId(s);
  const now = new Date();
  await getDb().update(sandboxes).set({ claimedAt: now }).where(eq(sandboxes.id, id));
  const owner = await addMember(id, "owner");
  return { id, owner };
}

// Members list oldest first, so each one gets a later time even within one millisecond.
let clock = Date.now();

async function addMember(orgId: string, role: "owner" | "admin" | "editor" | "viewer", email = `${newId("u").toLowerCase()}@acme.example`) {
  clock = Math.max(clock + 1, Date.now());
  const now = new Date(clock);
  const user = { id: newId("usr"), name: "Test Person", email, emailVerified: true, image: null, createdAt: now, updatedAt: now };
  const member = { id: newId("mem"), sandboxId: orgId, userId: user.id, role, createdAt: now, updatedAt: now };
  const db = getDb();
  await db.batch([db.insert(users).values(user), db.insert(members).values(member)]);
  return { user, member };
}

describe("organization", () => {
  it("reads and updates the organization", async () => {
    const s = await newSandbox();
    const got = await contract("GET", ORG, ORG, { key: s.server });
    expect(got.json.claimed).toBe(false);
    expect(got.json.expires_at).not.toBeNull();
    expect(got.json.slug).toMatch(/^sandbox-/);

    const slug = `acme-${Date.now()}`;
    const upd = await contract("PATCH", ORG, ORG, { key: s.server, body: { name: "Acme", slug } });
    expect(upd.json).toMatchObject({ name: "Acme", slug });

    const bad = await contract("PATCH", ORG, ORG, { key: s.server, body: { slug: "Not A Slug" } });
    expect(bad.status).toBe(400);

    const other = await newSandbox();
    const taken = await contract("PATCH", ORG, ORG, { key: other.server, body: { slug } });
    expect(taken.status).toBe(409);
    expect(taken.json.error.code).toBe("slug_already_exists");

    const viewer = await keyWithRole(s, "viewer");
    expect((await contract("GET", ORG, ORG, { key: viewer })).status).toBe(200);
    const denied = await contract("PATCH", ORG, ORG, { key: viewer, body: { name: "Nope" } });
    expect(denied.status).toBe(403);
    expect(denied.json.error.code).toBe("insufficient_role");
  });

  it("keeps a claimed sandbox alive after its expiry", async () => {
    const s = await newSandbox();
    const { id } = await claim(s);
    await getDb().update(sandboxes).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(sandboxes.id, id));
    const sandbox = await contract("GET", "/v1/sandbox", "/v1/sandbox", { key: s.server });
    expect(sandbox.json.expires_at).toBeNull();
    const org = await contract("GET", ORG, ORG, { key: s.server });
    expect(org.json).toMatchObject({ claimed: true, expires_at: null });
  });
});

describe("key roles", () => {
  it("creates keys with roles and defaults server keys to admin", async () => {
    const s = await newSandbox();
    const list = await contract("GET", KEYS, KEYS, { key: s.server });
    expect(list.json.data.map((k: { role: string | null }) => k.role).sort()).toEqual(["admin", null]);
    const created = await contract("POST", KEYS, KEYS, { key: s.server, body: { type: "server", role: "editor" } });
    expect(created.json.role).toBe("editor");
    const plain = await contract("POST", KEYS, KEYS, { key: s.server, body: { type: "server" } });
    expect(plain.json.role).toBe("admin");
    const bad = await contract("POST", KEYS, KEYS, { key: s.server, body: { type: "client", role: "viewer" } });
    expect(bad.status).toBe(422);
    expect(bad.json.error.code).toBe("role_not_allowed");
  });

  it("treats server keys without a stored role as admin keys", async () => {
    const s = await newSandbox();
    await getDb().update(apiKeys).set({ role: null }).where(eq(apiKeys.id, s.serverKeyId));
    const list = await contract("GET", KEYS, KEYS, { key: s.server });
    expect(list.json.data.find((k: { id: string }) => k.id === s.serverKeyId).role).toBe("admin");
  });

  it("lets viewers read but not write", async () => {
    const s = await newSandbox();
    const viewer = await keyWithRole(s, "viewer");
    expect((await call("GET", "/v1/projects/demo/flags", { key: viewer })).status).toBe(200);
    expect((await call("GET", "/v1/projects/demo/flags/dark-mode/environments/production", { key: viewer })).status).toBe(200);
    expect((await call("POST", "/v1/evaluate", { key: viewer, body: { project: "demo", environment: "production", flag: "dark-mode", context: { key: "u1" } } })).status).toBe(200);
    const write = await contract("POST", "/v1/projects/{project}/flags", "/v1/projects/demo/flags", {
      key: viewer,
      body: { key: "viewer-flag", name: "Nope", type: "boolean" },
    });
    expect(write.status).toBe(403);
    expect(write.json.error.code).toBe("insufficient_role");
    const toggle = await contract("POST", TOGGLE, "/v1/projects/demo/flags/dark-mode/environments/staging/toggle", { key: viewer });
    expect(toggle.json.error.code).toBe("insufficient_role");
    const keys = await contract("GET", KEYS, KEYS, { key: viewer });
    expect(keys.status).toBe(403);
  });

  it("lets editors change flags but not projects, keys, or webhooks", async () => {
    const s = await newSandbox();
    const editor = await keyWithRole(s, "editor");
    const flag = await call("POST", "/v1/projects/demo/flags", { key: editor, body: { key: "editor-flag", name: "Editor flag", type: "boolean" } });
    expect(flag.status).toBe(201);
    expect((await call("POST", "/v1/projects/demo/flags/editor-flag/environments/staging/toggle", { key: editor })).status).toBe(200);
    for (const [method, path, body] of [
      ["POST", "/v1/projects", { key: "nope", name: "Nope" }],
      ["POST", "/v1/projects/demo/environments", { key: "qa", name: "QA" }],
      ["GET", "/v1/api-keys", undefined],
      ["GET", "/v1/projects/demo/webhooks", undefined],
      ["GET", "/v1/invitations", undefined],
    ] as const) {
      const res = await call(method, path, { key: editor, body });
      expect(res.status, `${method} ${path}`).toBe(403);
      expect(res.json.error.code).toBe("insufficient_role");
    }
  });
});

describe("environment protection", () => {
  it("limits who can change flag configs in a protected environment", async () => {
    const s = await newSandbox();
    const editor = await keyWithRole(s, "editor");
    const admin = await keyWithRole(s, "admin");
    const toggle = "/v1/projects/demo/flags/dark-mode/environments/production/toggle";

    const set = await contract("PUT", PROTECTION, "/v1/projects/demo/environments/production/protection", {
      key: s.server,
      body: { enabled: true, allowed_roles: ["admin"] },
    });
    expect(set.json.protection).toEqual({ enabled: true, allowed_roles: ["admin"] });
    const env = await contract("GET", ENV, "/v1/projects/demo/environments/production", { key: editor });
    expect(env.json.protection.enabled).toBe(true);

    const blocked = await contract("POST", TOGGLE, toggle, { key: editor });
    expect(blocked.status).toBe(403);
    expect(blocked.json.error.code).toBe("environment_protected");
    const put = await call("PUT", "/v1/projects/demo/flags/dark-mode/environments/production", {
      key: editor,
      body: { enabled: true, default_variation: "off", off_variation: "off" },
    });
    expect(put.json.error.code).toBe("environment_protected");
    expect((await call("POST", toggle, { key: admin })).status).toBe(200);
    // Other environments aren't affected.
    expect((await call("POST", "/v1/projects/demo/flags/dark-mode/environments/staging/toggle", { key: editor })).status).toBe(200);

    await contract("PUT", PROTECTION, "/v1/projects/demo/environments/production/protection", {
      key: s.server,
      body: { enabled: true, allowed_roles: ["admin", "editor"] },
    });
    expect((await call("POST", toggle, { key: editor })).status).toBe(200);

    const off = await contract("PUT", PROTECTION, "/v1/projects/demo/environments/production/protection", {
      key: s.server,
      body: { enabled: false, allowed_roles: ["admin"] },
    });
    expect(off.json.protection).toEqual({ enabled: false, allowed_roles: [] });
  });

  it("documents its errors", async () => {
    const s = await newSandbox();
    const editor = await keyWithRole(s, "editor");
    const path = "/v1/projects/demo/environments/production/protection";
    expect((await contract("PUT", PROTECTION, path, { key: editor, body: { enabled: true, allowed_roles: [] } })).status).toBe(403);
    expect((await contract("PUT", PROTECTION, path, { key: s.server, body: { enabled: true, allowed_roles: ["owner"] } })).status).toBe(400);
    expect((await contract("PUT", PROTECTION, "/v1/projects/demo/environments/nope/protection", { key: s.server, body: { enabled: false, allowed_roles: [] } })).status).toBe(404);
  });
});

describe("members", () => {
  it("lists, reads, updates, and removes members", async () => {
    const s = await newSandbox();
    const { id, owner } = await claim(s);
    const { member } = await addMember(id, "editor");

    const list = await contract("GET", MEMBERS, MEMBERS, { key: s.server });
    expect(list.json.data.map((m: { role: string }) => m.role)).toEqual(["owner", "editor"]);
    const owners = await contract("GET", MEMBERS, `${MEMBERS}?role=owner`, { key: s.server });
    expect(owners.json.data).toHaveLength(1);

    const got = await contract("GET", MEMBER, `${MEMBERS}/${member.id}`, { key: s.server });
    expect(got.json.user.email).toMatch(/@acme\.example$/);
    const upd = await contract("PATCH", MEMBER, `${MEMBERS}/${member.id}`, { key: s.server, body: { role: "admin" } });
    expect(upd.json.role).toBe("admin");

    const toOwner = await contract("PATCH", MEMBER, `${MEMBERS}/${member.id}`, { key: s.server, body: { role: "owner" } });
    // Only owners can make owners, and keys are never owners.
    expect(toOwner.status).toBe(403);
    expect(toOwner.json.error.code).toBe("insufficient_role");
    const ownerChange = await contract("PATCH", MEMBER, `${MEMBERS}/${owner.member.id}`, { key: s.server, body: { role: "viewer" } });
    expect(ownerChange.status).toBe(403);
    expect(ownerChange.json.error.code).toBe("insufficient_role");
    expect((await contract("DELETE", MEMBER, `${MEMBERS}/${owner.member.id}`, { key: s.server })).status).toBe(403);

    const viewer = await keyWithRole(s, "viewer");
    expect((await contract("GET", MEMBERS, MEMBERS, { key: viewer })).status).toBe(200);
    expect((await contract("DELETE", MEMBER, `${MEMBERS}/${member.id}`, { key: viewer })).status).toBe(403);

    expect((await contract("DELETE", MEMBER, `${MEMBERS}/${member.id}`, { key: s.server })).status).toBe(204);
    expect((await contract("GET", MEMBER, `${MEMBERS}/${member.id}`, { key: s.server })).status).toBe(404);
    expect((await contract("PATCH", MEMBER, `${MEMBERS}/mem_nope`, { key: s.server, body: { role: "viewer" } })).status).toBe(404);
    expect((await contract("DELETE", MEMBER, `${MEMBERS}/mem_nope`, { key: s.server })).status).toBe(404);
  });

  it("returns no members for an unclaimed sandbox", async () => {
    const s = await newSandbox();
    const list = await contract("GET", MEMBERS, MEMBERS, { key: s.server });
    expect(list.json.data).toEqual([]);
  });
});

describe("invitations", () => {
  it("can't invite from an unclaimed sandbox", async () => {
    const s = await newSandbox();
    const res = await contract("POST", INVITES, INVITES, { key: s.server, body: { email: "alex@acme.example", role: "viewer" } });
    expect(res.status).toBe(409);
    expect(res.json.error.code).toBe("organization_not_claimed");
  });

  it("invites, lists, and revokes", async () => {
    const s = await newSandbox();
    const { id, owner } = await claim(s);

    const created = await contract("POST", INVITES, INVITES, { key: s.server, body: { email: "Alex@Acme.example", role: "viewer" } });
    expect(created.status).toBe(201);
    expect(created.json).toMatchObject({ email: "alex@acme.example", role: "viewer", status: "pending", invited_by: { type: "api_key", id: s.serverKeyId } });
    const days = (Date.parse(created.json.expires_at) - Date.parse(created.json.created_at)) / 86_400_000;
    expect(days).toBe(7);

    const again = await contract("POST", INVITES, INVITES, { key: s.server, body: { email: "alex@acme.example", role: "editor" } });
    expect(again.json.error.code).toBe("invitation_already_pending");
    const member = await contract("POST", INVITES, INVITES, { key: s.server, body: { email: owner.user.email, role: "admin" } });
    expect(member.json.error.code).toBe("already_a_member");
    expect((await contract("POST", INVITES, INVITES, { key: s.server, body: { email: "not-an-email", role: "viewer" } })).status).toBe(400);
    expect((await contract("POST", INVITES, INVITES, { key: s.server, body: { email: "x@acme.example", role: "owner" } })).status).toBe(400);

    // An expired invitation shows as expired and doesn't block a new one.
    const now = Date.now();
    await getDb().insert(invitations).values({
      id: newId("inv"), sandboxId: id, email: "old@acme.example", role: "editor", tokenHash: newId("h"), inviterType: "api_key",
      inviterId: s.serverKeyId, inviterName: null, createdAt: new Date(now - 10 * 86_400_000), expiresAt: new Date(now - 3 * 86_400_000), acceptedAt: null, revokedAt: null,
    });
    const expired = await contract("GET", INVITES, `${INVITES}?status=expired`, { key: s.server });
    expect(expired.json.data.map((i: { email: string }) => i.email)).toEqual(["old@acme.example"]);
    expect((await contract("POST", INVITES, INVITES, { key: s.server, body: { email: "old@acme.example", role: "editor" } })).status).toBe(201);

    const pending = await contract("GET", INVITES, `${INVITES}?status=pending`, { key: s.server });
    expect(pending.json.data).toHaveLength(2);

    const revoked = await contract("DELETE", INVITE, `${INVITES}/${created.json.id}`, { key: s.server });
    expect(revoked.json).toMatchObject({ status: "revoked" });
    const twice = await contract("DELETE", INVITE, `${INVITES}/${created.json.id}`, { key: s.server });
    expect(twice.status).toBe(409);
    expect(twice.json.error.code).toBe("invitation_not_pending");
    expect((await contract("DELETE", INVITE, `${INVITES}/inv_nope`, { key: s.server })).status).toBe(404);

    const editor = await keyWithRole(s, "editor");
    expect((await contract("POST", INVITES, INVITES, { key: editor, body: { email: "y@acme.example", role: "viewer" } })).status).toBe(403);
    expect((await contract("DELETE", INVITE, `${INVITES}/${created.json.id}`, { key: editor })).status).toBe(403);
    expect((await contract("GET", INVITES, INVITES, { key: editor })).status).toBe(403);
  });

  it("replays an invitation with the same idempotency key", async () => {
    const s = await newSandbox();
    await claim(s);
    const opts = { key: s.server, body: { email: "idem@acme.example", role: "viewer" }, headers: { "Idempotency-Key": "invite-1" } };
    const first = await contract("POST", INVITES, INVITES, opts);
    const second = await contract("POST", INVITES, INVITES, opts);
    expect(second.json.id).toBe(first.json.id);
    const mismatch = await contract("POST", INVITES, INVITES, { ...opts, body: { email: "other@acme.example", role: "viewer" } });
    expect(mismatch.status).toBe(422);
  });
});

describe("audit log", () => {
  it("records organization-wide changes with their actor", async () => {
    const s = await newSandbox();
    const { id } = await claim(s);
    const { member } = await addMember(id, "editor");
    const editor = await keyWithRole(s, "editor");
    await call("PATCH", ORG, { key: s.server, body: { name: "Acme" } });
    await call("PATCH", `${MEMBERS}/${member.id}`, { key: s.server, body: { role: "viewer" } });
    await call("POST", INVITES, { key: s.server, body: { email: "audit@acme.example", role: "viewer" } });
    await call("PUT", "/v1/projects/demo/environments/production/protection", { key: s.server, body: { enabled: true, allowed_roles: [] } });
    await call("POST", "/v1/projects/demo/flags/dark-mode/environments/staging/toggle", { key: editor });

    const log = await contract("GET", AUDIT, AUDIT, { key: s.server });
    const types = log.json.data.map((e: { type: string }) => e.type);
    expect(types).toEqual([
      "flag.config.updated",
      "environment.protection.updated",
      "invitation.created",
      "member.updated",
      "organization.updated",
      "api_key.created",
    ]);
    expect(log.json.data[0].actor).toMatchObject({ type: "api_key", name: "editor key" });
    const memberEvent = log.json.data[3];
    expect(memberEvent).toMatchObject({ project_id: null, actor: { type: "api_key", id: s.serverKeyId, name: "Default server key" } });
    expect(memberEvent.diff).toMatchObject({ before: { role: "editor" }, after: { role: "viewer" } });

    const byType = await contract("GET", AUDIT, `${AUDIT}?type=member.updated`, { key: s.server });
    expect(byType.json.data).toHaveLength(1);
    const byProject = await contract("GET", AUDIT, `${AUDIT}?project=demo`, { key: s.server });
    expect(byProject.json.data.map((e: { type: string }) => e.type)).toEqual(["flag.config.updated", "environment.protection.updated"]);
    const byActor = await contract("GET", AUDIT, `${AUDIT}?actor=${s.serverKeyId}&actor_type=api_key`, { key: s.server });
    expect(byActor.json.data).toHaveLength(5);
    const byUser = await contract("GET", AUDIT, `${AUDIT}?actor_type=user`, { key: s.server });
    expect(byUser.json.data).toEqual([]);
    const before = await contract("GET", AUDIT, `${AUDIT}?created_before=2000-01-01T00:00:00Z`, { key: s.server });
    expect(before.json.data).toEqual([]);
    expect((await contract("GET", AUDIT, `${AUDIT}?project=nope`, { key: s.server })).status).toBe(404);
    expect((await contract("GET", AUDIT, `${AUDIT}?type=bogus`, { key: s.server })).status).toBe(400);

    // The project's event log has its own events only.
    const project = await call("GET", "/v1/projects/demo/events", { key: s.server });
    expect(project.json.data.map((e: { type: string }) => e.type)).toEqual(["flag.config.updated", "environment.protection.updated"]);

    // Another organization's events never show up.
    const other = await newSandbox();
    const otherLog = await contract("GET", AUDIT, AUDIT, { key: other.server });
    expect(otherLog.json.data).toEqual([]);
  });

  it("records key revocations", async () => {
    const s = await newSandbox();
    const created = await call("POST", KEYS, { key: s.server, body: { type: "client" } });
    await call("DELETE", `${KEYS}/${created.json.id}`, { key: s.server });
    const log = await contract("GET", AUDIT, `${AUDIT}?type=api_key.revoked`, { key: s.server });
    expect(log.json.data[0].diff.before).toMatchObject({ id: created.json.id, revoked_at: null });
  });
});
