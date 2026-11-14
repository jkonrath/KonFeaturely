import { describe, expect, it } from "vitest";
import { app } from "@/api/app";
import { newSandbox } from "./helpers";
import { checkResponse } from "./spec";

describe("GET /v1/health", () => {
  it("matches the spec", async () => {
    const res = await app.request("/v1/health");
    expect(res.status).toBe(200);
    expect(await checkResponse("/v1/health", "get", res.clone())).toEqual([]);
    expect(await res.json()).toEqual({ status: "ok", version: "1.0.0", commit: null });
  });

  it("sends a request ID header", async () => {
    const res = await app.request("/v1/health");
    expect(res.headers.get("x-request-id")).toMatch(/^req_[0-9A-Za-z]{12}$/);
  });
});

describe("unknown routes", () => {
  it("return the spec's 404 error shape", async () => {
    const { server } = await newSandbox();
    const res = await app.request("/v1/nope", { headers: { Authorization: `Bearer ${server}` } });
    expect(res.status).toBe(404);
    // Any documented 404 uses the shared NotFound response, so check against one.
    expect(await checkResponse("/v1/projects/{project}", "get", res.clone())).toEqual([]);
    const body = await res.json();
    expect(body.error.code).toBe("resource_not_found");
    expect(body.error.request_id).toBe(res.headers.get("x-request-id"));
  });
});
