import { describe, expect, it } from "vitest";
import { call, newSandbox } from "./helpers";

const origin = { Origin: "https://shop.example" };
const body = { project: "demo", environment: "production", context: { key: "user-1" } };

describe("CORS", () => {
  it("answers a preflight for the evaluate endpoints without an API key", async () => {
    for (const path of ["/v1/evaluate", "/v1/evaluate/batch"]) {
      const { res } = await call("OPTIONS", path, {
        headers: { ...origin, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "authorization,content-type" },
      });
      expect(res.status).toBe(204);
      expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
      expect(res.headers.get("Access-Control-Allow-Methods")).toContain("POST");
      expect(res.headers.get("Access-Control-Allow-Headers")).toContain("Authorization");
      expect(res.headers.get("Access-Control-Allow-Credentials")).toBeNull();
      expect(res.headers.get("Access-Control-Max-Age")).toBe("86400");
    }
  });

  it("adds CORS headers to evaluate responses, including errors", async () => {
    const { client } = await newSandbox();
    const ok = await call("POST", "/v1/evaluate/batch", { key: client, body, headers: origin });
    expect(ok.status).toBe(200);
    expect(ok.res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(ok.res.headers.get("Access-Control-Expose-Headers")).toContain("X-Request-Id");

    const bad = await call("POST", "/v1/evaluate", { key: "kf_ck_nope", body: { ...body, flag: "x" }, headers: origin });
    expect(bad.status).toBe(401);
    expect(bad.res.headers.get("Access-Control-Allow-Origin")).toBe("*");
  });

  it("allows the health check", async () => {
    const { res } = await call("GET", "/v1/health", { headers: origin });
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
  });

  it("keeps endpoints that need a server key closed to browsers", async () => {
    const { server } = await newSandbox();
    const preflight = await call("OPTIONS", "/v1/projects", { headers: { ...origin, "Access-Control-Request-Method": "GET" } });
    expect(preflight.res.headers.get("Access-Control-Allow-Origin")).toBeNull();

    const list = await call("GET", "/v1/projects", { key: server, headers: origin });
    expect(list.status).toBe(200);
    expect(list.res.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });
});
