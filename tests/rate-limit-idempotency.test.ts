import { afterEach, describe, expect, it, vi } from "vitest";
import { getDb } from "@/db/client";
import { idempotencyKeys } from "@/db/schema";
import { sha256Hex } from "@/api/ids";
import { call, contract, newSandbox } from "./helpers";

afterEach(() => vi.restoreAllMocks());

// A fixed clock 30 seconds into a window, so a test can't straddle two windows.
function freezeClock(ms = Date.UTC(2026, 10, 13, 12, 0, 30)) {
  vi.spyOn(Date, "now").mockReturnValue(ms);
  return ms;
}

describe("rate limits", () => {
  it("counts requests per key and returns 429 after 60 in a minute", async () => {
    const s = await newSandbox();
    const now = freezeClock();
    const reset = String((Math.floor(now / 60_000) + 1) * 60);

    const first = await call("GET", "/v1/sandbox", { key: s.server });
    expect(first.res.headers.get("X-RateLimit-Limit")).toBe("60");
    expect(first.res.headers.get("X-RateLimit-Remaining")).toBe("59");
    expect(first.res.headers.get("X-RateLimit-Reset")).toBe(reset);

    for (let i = 0; i < 59; i++) await call("GET", "/v1/sandbox", { key: s.server });

    const limited = await contract("GET", "/v1/sandbox", "/v1/sandbox", { key: s.server });
    expect(limited.status).toBe(429);
    expect(limited.json.error).toMatchObject({ type: "rate_limit_error", code: "rate_limit_exceeded" });
    expect(limited.res.headers.get("X-RateLimit-Remaining")).toBe("0");
    expect(limited.res.headers.get("Retry-After")).toBe("30");
    expect(limited.res.headers.get("X-Request-Id")).toMatch(/^req_/);

    // Other keys have their own count.
    const other = await call("POST", "/v1/evaluate", { key: s.client, body: { flag: "dark-mode", project: "demo", environment: "development", context: { key: "u1" } } });
    expect(other.status).toBe(200);
    expect(other.res.headers.get("X-RateLimit-Remaining")).toBe("59");

    // The next window starts fresh.
    vi.spyOn(Date, "now").mockReturnValue(now + 30_000);
    const later = await call("GET", "/v1/sandbox", { key: s.server });
    expect(later.status).toBe(200);
    expect(later.res.headers.get("X-RateLimit-Remaining")).toBe("59");
  });

  it("limits sandbox creation to 10 an hour per IP address", async () => {
    freezeClock();
    const headers = { "X-Forwarded-For": "203.0.113.7, 10.0.0.1" };
    for (let i = 0; i < 10; i++) expect((await call("POST", "/v1/sandbox", { headers })).status).toBe(201);
    const limited = await contract("POST", "/v1/sandbox", "/v1/sandbox", { headers });
    expect(limited.status).toBe(429);
    expect(limited.json.error).toMatchObject({ type: "rate_limit_error", code: "rate_limit_exceeded" });
    expect(limited.res.headers.get("Retry-After")).toBe(String(60 * 60 - 30));
    const elsewhere = await call("POST", "/v1/sandbox", { headers: { "X-Forwarded-For": "198.51.100.2" } });
    expect(elsewhere.status).toBe(201);
  });

  it("caps sandbox creation for the whole site with SANDBOX_HOURLY_LIMIT", async () => {
    freezeClock(Date.UTC(2026, 10, 13, 15, 0, 30));
    vi.stubEnv("SANDBOX_HOURLY_LIMIT", "3");
    for (let i = 0; i < 3; i++) expect((await call("POST", "/v1/sandbox", { headers: { "X-Forwarded-For": `192.0.2.${i + 50}` } })).status).toBe(201);
    const limited = await contract("POST", "/v1/sandbox", "/v1/sandbox", { headers: { "X-Forwarded-For": "192.0.2.99" } });
    expect(limited.status).toBe(429);
    expect(limited.json.error.message).toMatch(/Too many sandboxes/);

    // 0 turns sandbox creation off.
    vi.stubEnv("SANDBOX_HOURLY_LIMIT", "0");
    vi.spyOn(Date, "now").mockReturnValue(Date.UTC(2026, 10, 13, 16, 0, 30));
    expect((await call("POST", "/v1/sandbox", { headers: { "X-Forwarded-For": "192.0.2.100" } })).status).toBe(429);
    vi.unstubAllEnvs();
  });

  it("doesn't limit the health check", async () => {
    const res = await call("GET", "/v1/health");
    expect(res.res.headers.get("X-RateLimit-Limit")).toBeNull();
  });
});

describe("idempotency keys", () => {
  it("replays the original response for a retry", async () => {
    const s = await newSandbox();
    const opts = { key: s.server, headers: { "Idempotency-Key": "create-mobile" }, body: { key: "mobile-app", name: "Mobile app" } };
    const first = await contract("POST", "/v1/projects", "/v1/projects", opts);
    expect(first.status).toBe(201);
    expect(first.res.headers.get("Idempotent-Replayed")).toBeNull();

    const retry = await contract("POST", "/v1/projects", "/v1/projects", opts);
    expect(retry.status).toBe(201);
    expect(retry.json).toEqual(first.json);
    expect(retry.res.headers.get("Idempotent-Replayed")).toBe("true");

    // Without the header, the same request is a new request and hits the duplicate key.
    const again = await call("POST", "/v1/projects", { key: s.server, body: opts.body });
    expect(again.json.error.code).toBe("key_already_exists");
  });

  it("replays errors too, but lets a key be reused across sandboxes", async () => {
    const a = await newSandbox();
    const b = await newSandbox();
    const opts = { headers: { "Idempotency-Key": "k1" }, body: { key: "demo", name: "Dup" } };
    const first = await call("POST", "/v1/projects", { key: a.server, ...opts });
    expect(first.status).toBe(409);
    const retry = await call("POST", "/v1/projects", { key: a.server, ...opts });
    expect(retry.status).toBe(409);
    expect(retry.json).toEqual(first.json);
    expect(retry.res.headers.get("Idempotent-Replayed")).toBe("true");

    const other = await call("POST", "/v1/projects", { key: b.server, headers: opts.headers, body: { key: "web", name: "Web" } });
    expect(other.status).toBe(201);
  });

  it("returns 422 when a key is reused with a different request", async () => {
    const s = await newSandbox();
    const headers = { "Idempotency-Key": "k2" };
    await call("POST", "/v1/projects", { key: s.server, headers, body: { key: "one", name: "One" } });
    const mismatch = await contract("POST", "/v1/projects", "/v1/projects", { key: s.server, headers, body: { key: "two", name: "Two" } });
    expect(mismatch.status).toBe(422);
    expect(mismatch.json.error).toMatchObject({ code: "idempotency_key_mismatch", param: "Idempotency-Key" });

    const otherPath = await contract("POST", "/v1/projects/{project}/flags/{flag}/archive", "/v1/projects/demo/flags/dark-mode/archive", { key: s.server, headers });
    expect(otherPath.status).toBe(422);
  });

  it("returns 409 while the first request is still running", async () => {
    const s = await newSandbox();
    const body = JSON.stringify({ key: "web", name: "Web" });
    const sandbox = (await call("GET", "/v1/sandbox", { key: s.server })).json;
    await getDb().insert(idempotencyKeys).values({
      scope: `sbx:${sandbox.id}`,
      key: "k3",
      requestHash: await sha256Hex(`POST /v1/projects\n${body}`),
      status: "in_progress",
      createdAt: new Date(),
    });
    const res = await contract("POST", "/v1/projects", "/v1/projects", { key: s.server, headers: { "Idempotency-Key": "k3" }, body });
    expect(res.status).toBe(409);
    expect(res.json.error).toMatchObject({ code: "idempotency_key_in_use", param: "Idempotency-Key" });
  });

  it("forgets keys after 24 hours", async () => {
    const s = await newSandbox();
    const now = freezeClock(Date.now());
    const headers = { "Idempotency-Key": "k4" };
    const first = await call("POST", "/v1/projects/demo/flags/dark-mode/archive", { key: s.server, headers });
    vi.spyOn(Date, "now").mockReturnValue(now + 24 * 60 * 60 * 1000 + 1);
    const later = await call("POST", "/v1/projects/demo/flags/dark-mode/unarchive", { key: s.server, headers });
    expect(first.status).toBe(200);
    expect(later.status).toBe(200);
    expect(later.res.headers.get("Idempotent-Replayed")).toBeNull();
  });

  it("works on sandbox creation and rejects an over-long key", async () => {
    const headers = { "Idempotency-Key": "new-sandbox", "X-Forwarded-For": "192.0.2.10" };
    const first = await contract("POST", "/v1/sandbox", "/v1/sandbox", { headers });
    const retry = await contract("POST", "/v1/sandbox", "/v1/sandbox", { headers });
    expect(retry.json.sandbox.id).toBe(first.json.sandbox.id);
    expect(retry.res.headers.get("Idempotent-Replayed")).toBe("true");

    const tooLong = await contract("POST", "/v1/sandbox", "/v1/sandbox", { headers: { "Idempotency-Key": "x".repeat(256) } });
    expect(tooLong.status).toBe(400);
    expect(tooLong.json.error).toMatchObject({ code: "invalid_parameter", param: "Idempotency-Key" });
  });

  it("ignores the header on evaluate", async () => {
    const s = await newSandbox();
    const headers = { "Idempotency-Key": "k5" };
    const body = { flag: "dark-mode", project: "demo", environment: "development", context: { key: "u1" } };
    await call("POST", "/v1/evaluate", { key: s.client, headers, body });
    const second = await call("POST", "/v1/evaluate", { key: s.client, headers, body: { ...body, context: { key: "u2" } } });
    expect(second.status).toBe(200);
    expect(second.res.headers.get("Idempotent-Replayed")).toBeNull();
  });
});
