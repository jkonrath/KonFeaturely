import { describe, expect, it } from "vitest";
import { checkResponse } from "./spec";

// Make sure the contract checker actually catches mismatches.
describe("checkResponse", () => {
  it("flags a body that doesn't match the schema", async () => {
    const res = Response.json({ status: "ok" });
    const problems = await checkResponse("/v1/health", "get", res);
    expect(problems.join("\n")).toContain("version");
  });

  it("flags an undocumented status", async () => {
    const res = Response.json({}, { status: 418 });
    expect(await checkResponse("/v1/health", "get", res)).toEqual([
      "The spec doesn't document a 418 for GET /v1/health.",
    ]);
  });
});
