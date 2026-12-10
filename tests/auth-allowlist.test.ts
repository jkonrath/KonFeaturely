import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getDb } from "@/db/client";
import { accounts, users } from "@/db/schema";
import { outbox } from "@/email/send";

// GitHub sign-in is configured when the auth instance is first created, so this
// file sets the variables before importing it. ALLOWED_GITHUB_IDS is read on
// every request, so each test turns it on or off with vi.stubEnv.
process.env.GITHUB_CLIENT_ID = "test-client-id";
process.env.GITHUB_CLIENT_SECRET = "test-client-secret";
const { getAuth } = await import("@/auth/auth");
const config = await import("@/auth/config");
const { mayStaySignedIn } = await import("@/auth/session");

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const ORIGIN = "http://localhost:3000";

/** Runs a whole GitHub sign-in, with GitHub's side faked, as the given GitHub account. */
async function signInWithGithub(profile: { id: number; login: string; email: string }) {
  const start = await getAuth().handler(
    new Request(`${ORIGIN}/api/auth/sign-in/social`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ORIGIN },
      body: JSON.stringify({ provider: "github", callbackURL: "/welcome", errorCallbackURL: "/sign-in" }),
    }),
  );
  const state = new URL((await start.json()).url).searchParams.get("state")!;
  const cookie = start.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");

  const realFetch = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith("https://github.com/login/oauth/access_token")) {
      return Response.json({ access_token: "gho_test", token_type: "bearer", scope: "read:user,user:email" });
    }
    if (url === "https://api.github.com/user") return Response.json({ ...profile, name: profile.login, avatar_url: null });
    if (url === "https://api.github.com/user/emails") return Response.json([{ email: profile.email, primary: true, verified: true }]);
    return realFetch(input, init);
  });
  const back = await getAuth().handler(
    new Request(`${ORIGIN}/api/auth/callback/github?code=abc&state=${state}`, { headers: { cookie }, redirect: "manual" }),
  );
  vi.restoreAllMocks();
  const location = new URL(back.headers.get("location")!, ORIGIN);
  const signedIn = back.headers.getSetCookie().some((c) => c.includes("session_token="));
  return { location, signedIn };
}

async function userByEmail(email: string) {
  const [user] = await getDb().select().from(users).where(eq(users.email, email));
  return user;
}

describe("limiting sign-in to listed GitHub accounts", () => {
  it("lets a listed GitHub account sign in", async () => {
    vi.stubEnv("ALLOWED_GITHUB_IDS", "4489921, 12345");
    const { location, signedIn } = await signInWithGithub({ id: 12345, login: "listed", email: "listed@acme.example" });
    expect(signedIn).toBe(true);
    expect(location.pathname).toBe("/welcome");
    const user = await userByEmail("listed@acme.example");
    expect(await mayStaySignedIn(user.id)).toBe(true);
  });

  it("turns away any other GitHub account without creating a user", async () => {
    vi.stubEnv("ALLOWED_GITHUB_IDS", "4489921");
    const { location, signedIn } = await signInWithGithub({ id: 777, login: "stranger", email: "stranger@acme.example" });
    expect(signedIn).toBe(false);
    expect(location.pathname).toBe("/sign-in");
    expect(location.searchParams.get("error")).toBe("sign_in_closed");
    expect(await userByEmail("stranger@acme.example")).toBeUndefined();
  });

  it("turns away a returning GitHub user who isn't listed, and ends their old session", async () => {
    // They signed up while sign-in was open.
    const before = await signInWithGithub({ id: 888, login: "earlybird", email: "earlybird@acme.example" });
    expect(before.signedIn).toBe(true);
    const user = await userByEmail("earlybird@acme.example");
    expect(await mayStaySignedIn(user.id)).toBe(true);

    vi.stubEnv("ALLOWED_GITHUB_IDS", "4489921");
    expect(await mayStaySignedIn(user.id)).toBe(false);
    const after = await signInWithGithub({ id: 888, login: "earlybird", email: "earlybird@acme.example" });
    expect(after.signedIn).toBe(false);
    expect(after.location.searchParams.get("error")).toBe("sign_in_closed");
  });

  it("checks the GitHub account, not the username", async () => {
    vi.stubEnv("ALLOWED_GITHUB_IDS", "4489921");
    // Someone who took a listed person's old username still has their own ID.
    const { signedIn } = await signInWithGithub({ id: 999, login: "jkonrath", email: "squatter@acme.example" });
    expect(signedIn).toBe(false);
  });

  it("turns off email sign-in, so no links are sent", async () => {
    vi.stubEnv("ALLOWED_GITHUB_IDS", "4489921");
    outbox.length = 0;
    const res = await getAuth().handler(
      new Request(`${ORIGIN}/api/auth/sign-in/magic-link`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: ORIGIN },
        body: JSON.stringify({ email: "someone@acme.example", callbackURL: "/welcome" }),
      }),
    );
    expect(res.status).toBe(403);
    expect(outbox).toHaveLength(0);
    expect(config.signInMethods()).toEqual({ email: false, github: true });
  });

  it("shuts out users who only ever signed in by email", async () => {
    const now = new Date();
    await getDb().insert(users).values({ id: "usr_emailonly", name: null, email: "emailonly@acme.example", emailVerified: true, image: null, createdAt: now, updatedAt: now });
    expect(await mayStaySignedIn("usr_emailonly")).toBe(true);
    vi.stubEnv("ALLOWED_GITHUB_IDS", "4489921");
    expect(await mayStaySignedIn("usr_emailonly")).toBe(false);
    const linked = await getDb().select().from(accounts).where(eq(accounts.userId, "usr_emailonly"));
    expect(linked).toHaveLength(0);
  });

  it("reads the list from the setting, and is off when it's blank", () => {
    expect(config.allowedGithubIds()).toBeNull();
    vi.stubEnv("ALLOWED_GITHUB_IDS", "  \n");
    expect(config.allowedGithubIds()).toBeNull();
    vi.stubEnv("ALLOWED_GITHUB_IDS", " 4489921,12345 678\n");
    expect([...config.allowedGithubIds()!]).toEqual(["4489921", "12345", "678"]);
  });
});
