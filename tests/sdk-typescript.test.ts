import { afterEach, describe, expect, it, vi } from "vitest";
import { app } from "@/api/app";
import { Flags, KonFeaturely, KonFeaturelyError, type EvaluationResult } from "../sdks/typescript/src/index";
import { call, newSandbox } from "./helpers";

// The TypeScript SDK in sdks/typescript, run against the real API in process.
const viaApp: typeof fetch = (input, init) => Promise.resolve(app.request(String(input), init));

const staff = { key: "user-1", attributes: { email: "ada@konfeaturely.dev", country: "US", plan: "pro" } };

function client(apiKey: string, extra: Partial<ConstructorParameters<typeof KonFeaturely>[0]> = {}) {
  return new KonFeaturely({
    apiKey,
    project: "demo",
    environment: "production",
    baseUrl: "https://konfeaturely.test",
    fetch: viaApp,
    refreshInterval: 0,
    ...extra,
  });
}

function result(flag: string, value: EvaluationResult["value"]): EvaluationResult {
  return { flag, value, variation: "v", reason: "DEFAULT", rule_id: null };
}

/** A fetch that answers from a queue of responses or errors. */
function scripted(...answers: Array<EvaluationResult[] | Error | number>) {
  const calls: RequestInit[] = [];
  const fn: typeof fetch = async (_input, init) => {
    calls.push(init ?? {});
    const next = answers.length > 1 ? answers.shift()! : answers[0];
    if (next instanceof Error) throw next;
    if (typeof next === "number") {
      return new Response(JSON.stringify({ error: { code: "invalid_api_key", message: "Bad key.", request_id: "req_x" } }), {
        status: next,
      });
    }
    return new Response(JSON.stringify({ data: next }), { status: 200 });
  };
  return { fn, calls };
}

afterEach(() => vi.useRealTimers());

describe("TypeScript SDK against the API", () => {
  it("identifies a user and answers flag checks from the batch result", async () => {
    const { client: clientKey } = await newSandbox();
    const kf = client(clientKey);
    const flags = await kf.identify(staff);

    expect(flags.fetchedAt).toBeInstanceOf(Date);
    expect(kf.isEnabled("new-checkout")).toBe(true); // staff rule
    expect(kf.getDetail("new-checkout")?.reason).toBe("RULE_MATCH");
    expect(kf.isEnabled("dark-mode", true)).toBe(false); // off in production
    expect(kf.getValue("banner-text", "")).toBe("Free shipping through December 31");
    expect(kf.getValue("max-upload-mb", 0)).toBe(50);
    expect(kf.isEnabled("no-such-flag", true)).toBe(true);
    expect(Object.keys(kf.flags().all()).sort()).toEqual(["banner-text", "dark-mode", "max-upload-mb", "new-checkout"]);
    kf.close();
  });

  it("evaluates many contexts and caches each one", async () => {
    const { server } = await newSandbox();
    let requests = 0;
    const counting: typeof fetch = (input, init) => {
      requests++;
      return viaApp(input, init);
    };
    const kf = client(server, { fetch: counting, refreshInterval: 60_000 });

    const us = await kf.evaluate({ key: "a", attributes: { country: "US" } });
    const gb = await kf.evaluate({ key: "b", attributes: { country: "GB" } });
    expect(us.getValue("banner-text", "")).toBe("Free shipping through December 31");
    expect(gb.getValue("banner-text", "")).toBe("Welcome back");

    await kf.evaluate({ key: "a", attributes: { country: "US" } });
    expect(requests).toBe(2);
    kf.close();
  });

  it("picks up a change on refresh and tells listeners", async () => {
    const { client: clientKey, server } = await newSandbox();
    const kf = client(clientKey);
    await kf.identify(staff);
    expect(kf.isEnabled("dark-mode")).toBe(false);

    const toggled = await call("POST", "/v1/projects/demo/flags/dark-mode/environments/production/toggle", {
      key: server,
      body: { enabled: true },
    });
    expect(toggled.status).toBe(200);

    const seen: Flags[] = [];
    kf.onChange((f) => seen.push(f));
    await kf.refresh();
    expect(kf.isEnabled("dark-mode")).toBe(true);
    expect(seen).toHaveLength(1);
    kf.close();
  });

  it("reports a bad key and falls back to defaults", async () => {
    const errors: KonFeaturelyError[] = [];
    const kf = client("kf_ck_not-a-real-key", { onError: (e) => errors.push(e) });
    const flags = await kf.identify(staff);

    expect(flags.fetchedAt).toBeNull();
    expect(kf.isEnabled("new-checkout")).toBe(false);
    expect(kf.getValue("banner-text", "Hello")).toBe("Hello");
    expect(errors).toHaveLength(1);
    expect(errors[0].status).toBe(401);
    expect(errors[0].code).toBe("invalid_api_key");
    expect(errors[0].requestId).toMatch(/^req_/);
  });
});

describe("TypeScript SDK behavior", () => {
  it("returns the fallback when the value has a different type", () => {
    const flags = new Flags([result("n", 10), result("s", "x"), result("j", { a: 1 }), result("l", ["a"]), result("b", true)]);
    expect(flags.getValue("n", "text")).toBe("text");
    expect(flags.isEnabled("s")).toBe(false);
    expect(flags.getValue("j", {})).toEqual({ a: 1 });
    expect(flags.getValue("j", [])).toEqual([]);
    expect(flags.getValue("l", [] as string[])).toEqual(["a"]);
    expect(flags.isEnabled("b")).toBe(true);
    expect(flags.getValue("n", null)).toBe(10);
  });

  it("keeps the last good flags when a refresh fails", async () => {
    const errors: KonFeaturelyError[] = [];
    const { fn } = scripted([result("x", true)], new TypeError("network down"));
    const kf = new KonFeaturely({ apiKey: "k", project: "p", environment: "e", fetch: fn, refreshInterval: 0, onError: (e) => errors.push(e) });

    await kf.identify({ key: "u" });
    expect(kf.isEnabled("x")).toBe(true);
    await kf.refresh();
    expect(kf.isEnabled("x")).toBe(true);
    expect(errors[0].message).toContain("couldn't reach the API");
    expect(errors[0].status).toBeUndefined();
  });

  it("refreshes in the background on the interval", async () => {
    vi.useFakeTimers();
    const { fn, calls } = scripted([result("x", false)], [result("x", true)]);
    const kf = new KonFeaturely({ apiKey: "k", project: "p", environment: "e", fetch: fn, refreshInterval: 1_000 });

    await kf.identify({ key: "u" });
    expect(kf.isEnabled("x")).toBe(false);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(calls).toHaveLength(2);
    expect(kf.isEnabled("x")).toBe(true);

    kf.close();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(calls).toHaveLength(2);
  });

  it("gives up after the timeout", async () => {
    vi.useFakeTimers();
    const errors: KonFeaturelyError[] = [];
    const hang: typeof fetch = (_input, init) =>
      new Promise((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("aborted"))));
    const kf = new KonFeaturely({ apiKey: "k", project: "p", environment: "e", fetch: hang, timeout: 100, refreshInterval: 0, onError: (e) => errors.push(e) });

    const pending = kf.identify({ key: "u" });
    await vi.advanceTimersByTimeAsync(100);
    await pending;
    expect(kf.isEnabled("x", true)).toBe(true);
    expect(errors[0].message).toContain("within 100 ms");
  });

  it("shares one request between concurrent evaluations and serves stale flags in an outage", async () => {
    const { fn, calls } = scripted([result("x", true)], new TypeError("down"));
    const kf = new KonFeaturely({ apiKey: "k", project: "p", environment: "e", fetch: fn, refreshInterval: 0 });

    const [a, b] = await Promise.all([kf.evaluate({ key: "u" }), kf.evaluate({ key: "u" })]);
    expect(calls).toHaveLength(1);
    expect(a).toBe(b);

    const stale = await kf.evaluate({ key: "u" });
    expect(calls).toHaveLength(2);
    expect(stale.isEnabled("x")).toBe(true);
  });

  it("sends the key, project, environment, and context", async () => {
    const { fn, calls } = scripted([]);
    const kf = new KonFeaturely({ apiKey: "kf_ck_abc", project: "demo", environment: "staging", fetch: fn, refreshInterval: 0 });
    await kf.identify({ key: "u", attributes: { plan: "pro" } });

    const headers = calls[0].headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer kf_ck_abc");
    expect(JSON.parse(String(calls[0].body))).toEqual({ project: "demo", environment: "staging", context: { key: "u", attributes: { plan: "pro" } } });
  });
});
