import { describe, expect, it } from "vitest";
import { call, contract, newSandbox } from "./helpers";

const staff = { key: "user-1", attributes: { email: "ada@konfeaturely.dev", country: "GB", plan: "free" } };
const shopper = { key: "user-2", attributes: { email: "bob@example.com", country: "US", plan: "pro" } };

describe("POST /v1/evaluate", () => {
  it("evaluates the seeded flags with each reason", async () => {
    const s = await newSandbox();
    const ev = (flag: string, context: object, extra: object = {}) =>
      contract("POST", "/v1/evaluate", "/v1/evaluate", {
        key: s.client,
        body: { project: "demo", environment: "production", flag, context, ...extra },
      });

    expect((await ev("new-checkout", staff)).json).toMatchObject({ flag: "new-checkout", value: true, variation: "on", reason: "RULE_MATCH" });
    expect((await ev("new-checkout", shopper)).json.reason).toBe("ROLLOUT");
    expect((await ev("dark-mode", staff)).json).toMatchObject({ value: false, reason: "OFF", rule_id: null });
    expect((await ev("banner-text", shopper)).json).toMatchObject({ value: "Free shipping through December 31", reason: "RULE_MATCH" });
    expect((await ev("banner-text", staff)).json).toMatchObject({ value: "Welcome back", reason: "DEFAULT" });
    expect((await ev("max-upload-mb", shopper)).json).toMatchObject({ value: 50, reason: "RULE_MATCH" });
    expect((await ev("new-chekout", staff, { default_value: false })).json).toEqual({
      flag: "new-chekout",
      value: false,
      variation: null,
      reason: "FLAG_NOT_FOUND",
      rule_id: null,
    });
  });

  it("gives the same answer every time for the same context", async () => {
    const s = await newSandbox();
    const body = { project: "demo", environment: "production", flag: "new-checkout", context: { key: "someone" } };
    const first = await call("POST", "/v1/evaluate", { key: s.server, body });
    for (let i = 0; i < 5; i++) {
      expect((await call("POST", "/v1/evaluate", { key: s.server, body })).json).toEqual(first.json);
    }
  });

  it("treats archived flags as not found", async () => {
    const s = await newSandbox();
    await call("POST", "/v1/projects/demo/flags/new-checkout/archive", { key: s.server });
    const { json } = await call("POST", "/v1/evaluate", {
      key: s.client,
      body: { project: "demo", environment: "production", flag: "new-checkout", context: staff },
    });
    expect(json.reason).toBe("FLAG_NOT_FOUND");
  });

  it("follows the kill switch", async () => {
    const s = await newSandbox();
    await call("POST", "/v1/projects/demo/flags/new-checkout/environments/production/toggle", { key: s.server, body: { enabled: false } });
    const { json } = await call("POST", "/v1/evaluate", {
      key: s.client,
      body: { project: "demo", environment: "production", flag: "new-checkout", context: staff },
    });
    expect(json).toMatchObject({ reason: "OFF", value: false });
  });

  it("returns 404 for an unknown environment", async () => {
    const s = await newSandbox();
    const { json } = await contract("POST", "/v1/evaluate", "/v1/evaluate", {
      key: s.client,
      body: { project: "demo", environment: "prod", flag: "new-checkout", context: staff },
    });
    expect(json.error).toMatchObject({ code: "resource_not_found", param: "environment" });
  });

  it("needs a context key", async () => {
    const s = await newSandbox();
    const { json } = await contract("POST", "/v1/evaluate", "/v1/evaluate", {
      key: s.client,
      body: { project: "demo", environment: "production", flag: "new-checkout", context: {} },
    });
    expect(json.error).toMatchObject({ code: "missing_parameter", param: "context.key" });
  });
});

describe("POST /v1/evaluate/batch", () => {
  it("evaluates every active flag, sorted by key", async () => {
    const s = await newSandbox();
    const { json } = await contract("POST", "/v1/evaluate/batch", "/v1/evaluate/batch", {
      key: s.client,
      body: { project: "demo", environment: "production", context: shopper },
    });
    expect(json.data.map((r: { flag: string }) => r.flag)).toEqual(["banner-text", "dark-mode", "max-upload-mb", "new-checkout"]);
  });

  it("evaluates only the flags asked for, in that order", async () => {
    const s = await newSandbox();
    const { json } = await contract("POST", "/v1/evaluate/batch", "/v1/evaluate/batch", {
      key: s.server,
      body: { project: "demo", environment: "development", context: shopper, flags: ["dark-mode", "nope"] },
    });
    expect(json.data).toEqual([
      { flag: "dark-mode", value: true, variation: "on", reason: "DEFAULT", rule_id: null },
      { flag: "nope", value: null, variation: null, reason: "FLAG_NOT_FOUND", rule_id: null },
    ]);
  });
});
