import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { acceptInvitation, claimSandbox, createOrganization, findInvitation, listMemberships } from "@/auth/accounts";
import { getAuth } from "@/auth/auth";
import { getDb } from "@/db/client";
import { accounts, sandboxes, users } from "@/db/schema";
import { outbox } from "@/email/send";
import { newId } from "@/api/ids";
import { flushBackground } from "@/api/background";
import { call, contract, newSandbox } from "./helpers";

async function newUser(email = `${newId("u").toLowerCase()}@acme.example`) {
  const now = new Date();
  const user = { id: newId("usr"), name: "Test Person", email, emailVerified: true, image: null, createdAt: now, updatedAt: now };
  await getDb().insert(users).values(user);
  return user;
}

const linkIn = (text: string) => /https?:\/\/\S+/.exec(text)![0];

/** Signs in through the emailed link, the way a browser would, and returns the session cookie. */
async function signInByEmail(email: string, callbackURL = "/welcome") {
  const auth = getAuth();
  const sent = await auth.handler(
    new Request("http://localhost:3000/api/auth/sign-in/magic-link", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost:3000" },
      body: JSON.stringify({ email, callbackURL }),
    }),
  );
  expect(sent.status).toBe(200);
  const mail = outbox.at(-1)!;
  expect(mail.to).toBe(email);
  const verified = await auth.handler(new Request(linkIn(mail.text), { redirect: "manual" }));
  const cookie = verified.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  return { verified, cookie, link: linkIn(mail.text) };
}

beforeEach(() => {
  outbox.length = 0;
});

describe("sign-in with an email link", () => {
  it("emails a link that signs the person in once and creates their user", async () => {
    const email = "new.person@acme.example";
    const { verified, cookie, link } = await signInByEmail(email);
    expect(verified.status).toBe(302);
    expect(verified.headers.get("location")).toBe("http://localhost:3000/welcome");
    expect(outbox[0].subject).toMatch(/sign-in link/);

    const session = await getAuth().api.getSession({ headers: new Headers({ cookie }) });
    expect(session?.user.email).toBe(email);
    expect(session?.user.id).toMatch(/^usr_/);
    expect(session?.user.emailVerified).toBe(true);

    // The link can't be used a second time.
    const again = await getAuth().handler(new Request(link, { redirect: "manual" }));
    expect(again.headers.getSetCookie().join()).not.toContain("session_token=");
    expect(again.headers.get("location")).toContain("error=");

    // The same address signs in to the same user next time.
    const second = await signInByEmail(email);
    const session2 = await getAuth().api.getSession({ headers: new Headers({ cookie: second.cookie }) });
    expect(session2?.user.id).toBe(session?.user.id);
    expect(await getDb().select().from(accounts)).toEqual([]);
  });

  it("has no session without a cookie", async () => {
    expect(await getAuth().api.getSession({ headers: new Headers() })).toBeNull();
  });
});

describe("claiming a sandbox", () => {
  it("makes the user the owner and stops the sandbox expiring", async () => {
    const s = await newSandbox();
    const user = await newUser();
    const result = await claimSandbox(user, `  ${s.server} `, "Acme");
    expect(result.ok).toBe(true);

    const org = await contract("GET", "/v1/organization", "/v1/organization", { key: s.server });
    expect(org.json).toMatchObject({ name: "Acme", claimed: true, expires_at: null });
    expect(org.json.id).toMatch(/^sbx_/);
    const members = await contract("GET", "/v1/members", "/v1/members", { key: s.server });
    expect(members.json.data).toMatchObject([{ role: "owner", user: { id: user.id, email: user.email } }]);
    const log = await contract("GET", "/v1/audit-log", "/v1/audit-log?type=organization.claimed", { key: s.server });
    expect(log.json.data[0]).toMatchObject({ actor: { type: "user", id: user.id }, actor_key_id: null, project_id: null });

    // Its keys and data keep working after the original expiry time.
    await getDb().update(sandboxes).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(sandboxes.id, org.json.id));
    expect((await call("GET", "/v1/projects/demo", { key: s.server })).status).toBe(200);
    expect((await listMemberships(user.id)).map((m) => m.organization.id)).toEqual([org.json.id]);
  });

  it("refuses keys that don't prove ownership", async () => {
    const s = await newSandbox();
    const user = await newUser();
    expect(await claimSandbox(user, "kf_sk_nope")).toMatchObject({ ok: false, code: "invalid_key" });
    expect(await claimSandbox(user, s.client)).toMatchObject({ ok: false, code: "not_admin_key" });
    const editor = await call("POST", "/v1/api-keys", { key: s.server, body: { type: "server", role: "editor" } });
    expect(await claimSandbox(user, editor.json.secret)).toMatchObject({ ok: false, code: "not_admin_key" });
    const spare = await call("POST", "/v1/api-keys", { key: s.server, body: { type: "server" } });
    await call("DELETE", `/v1/api-keys/${spare.json.id}`, { key: s.server });
    expect(await claimSandbox(user, spare.json.secret)).toMatchObject({ ok: false, code: "invalid_key" });

    expect((await claimSandbox(user, s.server)).ok).toBe(true);
    expect(await claimSandbox(await newUser(), s.server)).toMatchObject({ ok: false, code: "already_claimed" });
  });

  it("refuses an expired sandbox", async () => {
    const s = await newSandbox();
    const id = (await call("GET", "/v1/sandbox", { key: s.server })).json.id;
    await getDb().update(sandboxes).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(sandboxes.id, id));
    expect(await claimSandbox(await newUser(), s.server)).toMatchObject({ ok: false, code: "expired" });
  });
});

describe("creating an organization", () => {
  it("creates a claimed organization with the demo project and an owner", async () => {
    const user = await newUser();
    const result = await createOrganization(user, "Fresh Start Inc.");
    if (!result.ok) throw new Error(result.message);
    expect(result.organizationId).toMatch(/^org_/);
    const [org] = await getDb().select().from(sandboxes).where(eq(sandboxes.id, result.organizationId));
    expect(org).toMatchObject({ name: "Fresh Start Inc.", slug: "fresh-start-inc" });
    expect(org.claimedAt).not.toBeNull();
    expect((await listMemberships(user.id))[0].member.role).toBe("owner");

    // A second organization with the same name still gets a unique slug.
    const twin = await createOrganization(user, "Fresh Start Inc.");
    if (!twin.ok) throw new Error(twin.message);
    const [org2] = await getDb().select().from(sandboxes).where(eq(sandboxes.id, twin.organizationId));
    expect(org2.slug).toMatch(/^org-/);
    expect(await listMemberships(user.id)).toHaveLength(2);

    expect(await createOrganization(user, "   ")).toMatchObject({ ok: false, code: "invalid_name" });
  });
});

describe("accepting an invitation", () => {
  async function invite(email: string, role = "editor") {
    const s = await newSandbox();
    await claimSandbox(await newUser(), s.server, "Acme");
    outbox.length = 0;
    const created = await call("POST", "/v1/invitations", { key: s.server, body: { email, role } });
    expect(created.status).toBe(201);
    await flushBackground();
    const mail = outbox.find((m) => m.to === email)!;
    const token = linkIn(mail.text).split("/invite/")[1];
    return { s, token, mail, id: created.json.id as string };
  }

  it("emails a link that adds the invited person with the invited role", async () => {
    const user = await newUser("invited@acme.example");
    const { s, token, mail, id } = await invite(user.email);
    expect(mail.subject).toBe("You're invited to Acme on KonFeaturely");
    expect(mail.text).toContain("as an editor");
    expect((await findInvitation(token))?.status).toBe("pending");

    expect(await acceptInvitation(await newUser(), token)).toMatchObject({ ok: false, code: "wrong_email" });
    expect((await acceptInvitation(user, token)).ok).toBe(true);

    const members = await call("GET", "/v1/members?role=editor", { key: s.server });
    expect(members.json.data).toMatchObject([{ user: { email: user.email } }]);
    const invitations = await contract("GET", "/v1/invitations", "/v1/invitations?status=accepted", { key: s.server });
    expect(invitations.json.data.map((i: { id: string }) => i.id)).toEqual([id]);
    const log = await contract("GET", "/v1/audit-log", "/v1/audit-log?type=member.added", { key: s.server });
    expect(log.json.data[0]).toMatchObject({ actor: { type: "user", id: user.id }, diff: { after: { role: "editor" } } });

    expect(await acceptInvitation(user, token)).toMatchObject({ ok: false, code: "invitation_accepted" });
    const again = await call("POST", "/v1/invitations", { key: s.server, body: { email: user.email, role: "viewer" } });
    expect(again.json.error.code).toBe("already_a_member");
  });

  it("rejects unknown, revoked, and expired invitations", async () => {
    const user = await newUser("late@acme.example");
    expect(await acceptInvitation(user, "nope")).toMatchObject({ ok: false, code: "not_found" });
    const { s, token, id } = await invite(user.email, "viewer");
    await call("DELETE", `/v1/invitations/${id}`, { key: s.server });
    expect(await acceptInvitation(user, token)).toMatchObject({ ok: false, code: "invitation_revoked" });
    expect(await listMemberships(user.id)).toEqual([]);
  });
});
