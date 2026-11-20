import type { MiddlewareHandler } from "hono";

/**
 * For routes whose JSON body is optional: treats an empty body sent with
 * `Content-Type: application/json` as no body at all. Many HTTP clients and
 * generated SDKs send that header on every POST, and without this the empty body
 * fails to parse as JSON (400 `invalid_json`).
 */
export const allowEmptyJsonBody: MiddlewareHandler = async (c, next) => {
  const raw = c.req.raw;
  if (raw.headers.get("content-type")?.includes("application/json") && (await raw.clone().text()).trim() === "") {
    const headers = new Headers(raw.headers);
    headers.delete("content-type");
    headers.delete("content-length");
    c.req.raw = new Request(raw.url, { method: raw.method, headers });
  }
  await next();
};
