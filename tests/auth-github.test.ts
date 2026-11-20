import { afterEach, describe, expect, it, vi } from "vitest";

// GitHub sign-in is configured from the environment when the auth instance is
// first created, so this file sets the variables before importing it.
process.env.GITHUB_CLIENT_ID = "test-client-id";
process.env.GITHUB_CLIENT_SECRET = "test-client-secret";
const { getAuth } = await import("@/auth/auth");
const config = await import("@/auth/config");

afterEach(() => vi.unstubAllEnvs());

describe("sign-in with GitHub", () => {
  it("sends the browser to GitHub with our callback URL", async () => {
    const res = await getAuth().handler(
      new Request("http://localhost:3000/api/auth/sign-in/social", {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "http://localhost:3000" },
        body: JSON.stringify({ provider: "github", callbackURL: "/welcome" }),
      }),
    );
    expect(res.status).toBe(200);
    const url = new URL((await res.json()).url);
    expect(url.origin + url.pathname).toBe("https://github.com/login/oauth/authorize");
    expect(url.searchParams.get("client_id")).toBe("test-client-id");
    expect(url.searchParams.get("redirect_uri")).toBe("http://localhost:3000/api/auth/callback/github");
    expect(url.searchParams.get("scope")).toContain("user:email");
  });
});

describe("a failed GitHub sign-in", () => {
  it("comes back to the sign-in page with the error, instead of the home page", async () => {
    const start = await getAuth().handler(
      new Request("http://localhost:3000/api/auth/sign-in/social", {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "http://localhost:3000" },
        body: JSON.stringify({ provider: "github", callbackURL: "/app", errorCallbackURL: "/sign-in?next=%2Fapp" }),
      }),
    );
    const state = new URL((await start.json()).url).searchParams.get("state")!;
    const cookie = start.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");

    // GitHub answers the code exchange the way it does when the client secret is wrong.
    const realFetch = globalThis.fetch;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.startsWith("https://github.com/login/oauth/access_token")) {
        return Response.json({ error: "incorrect_client_credentials", error_description: "The client_id and/or client_secret passed are incorrect." });
      }
      return realFetch(input, init);
    });
    const back = await getAuth().handler(
      new Request(`http://localhost:3000/api/auth/callback/github?code=abc&state=${state}`, { headers: { cookie }, redirect: "manual" }),
    );
    vi.restoreAllMocks();
    expect(back.status).toBe(302);
    const location = new URL(back.headers.get("location")!, "http://localhost:3000");
    expect(location.pathname).toBe("/sign-in");
    expect(location.searchParams.get("next")).toBe("/app");
    expect(location.searchParams.get("error")).toBe("invalid_code");
  });
});

describe("an unknown or expired sign-in attempt", () => {
  it("comes back to the sign-in page with state_mismatch", async () => {
    const back = await getAuth().handler(new Request("http://localhost:3000/api/auth/callback/github?code=abc&state=not-a-real-state", { redirect: "manual" }));
    expect(back.status).toBe(302);
    const location = new URL(back.headers.get("location")!, "http://localhost:3000");
    expect(location.pathname).toBe("/sign-in");
    expect(location.searchParams.get("error")).toBe("state_mismatch");
  });
});

describe("auth settings", () => {
  it("ignores whitespace pasted around a setting", () => {
    vi.stubEnv("GITHUB_CLIENT_ID", "  Ov23abc\n");
    vi.stubEnv("GITHUB_CLIENT_SECRET", "secret123\n");
    expect(config.githubCredentials()).toEqual({ clientId: "Ov23abc", clientSecret: "secret123" });
    vi.stubEnv("GITHUB_CLIENT_SECRET", "   ");
    expect(config.githubCredentials()).toBeNull();
  });

  it("offers only the sign-in methods that are set up", () => {
    expect(config.signInMethods()).toEqual({ email: true, github: true });
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("GITHUB_CLIENT_SECRET", "");
    expect(config.signInMethods()).toEqual({ email: false, github: false });
    vi.stubEnv("RESEND_API_KEY", "re_test");
    expect(config.signInMethods()).toEqual({ email: true, github: false });
  });

  it("works out the site URL on Vercel", () => {
    expect(config.baseUrl()).toBe("http://localhost:3000");
    vi.stubEnv("VERCEL_URL", "konfeaturely-abc123.vercel.app");
    vi.stubEnv("VERCEL_BRANCH_URL", "konfeaturely-git-branch.vercel.app");
    vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "konfeaturely.vercel.app");
    expect(config.baseUrl()).toBe("https://konfeaturely-abc123.vercel.app");
    expect(config.trustedOrigins()).toContain("https://konfeaturely-git-branch.vercel.app");
    vi.stubEnv("VERCEL_ENV", "production");
    expect(config.baseUrl()).toBe("https://konfeaturely.vercel.app");
    vi.stubEnv("BETTER_AUTH_URL", "https://flags.example.com/");
    expect(config.baseUrl()).toBe("https://flags.example.com");
  });

  it("derives a signing secret from the Turso token when none is set", () => {
    vi.stubEnv("TURSO_AUTH_TOKEN", "turso-token");
    const derived = config.authSecret();
    expect(derived).toMatch(/^[0-9a-f]{64}$/);
    expect(derived).not.toContain("turso-token");
    vi.stubEnv("BETTER_AUTH_SECRET", "chosen");
    expect(config.authSecret()).toBe("chosen");
  });
});
