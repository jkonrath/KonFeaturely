import { expect } from "vitest";
import { app } from "@/api/app";
import { checkResponse } from "./spec";

type Options = { key?: string | null; body?: unknown; headers?: Record<string, string> };

/** Calls the API in-process and returns the response plus its parsed JSON body. */
export async function call(method: string, path: string, opts: Options = {}) {
  const headers: Record<string, string> = { ...opts.headers };
  if (opts.key) headers.Authorization = `Bearer ${opts.key}`;
  let body: string | undefined;
  if (opts.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body);
  }
  const res = await app.request(path, { method, headers, body });
  const text = await res.clone().text();
  return { res, status: res.status, json: text ? JSON.parse(text) : null };
}

/**
 * Calls the API and checks the response against the spec operation it belongs
 * to. `specPath` is the templated path, such as /v1/projects/{project}.
 */
export async function contract(method: string, specPath: string, path: string, opts: Options = {}) {
  const result = await call(method, path, opts);
  const problems = await checkResponse(specPath, method, result.res.clone());
  expect(problems, `${method} ${path} -> ${result.status} ${JSON.stringify(result.json)}`).toEqual([]);
  return result;
}

/** Creates a sandbox and returns its keys and demo project. */
export async function newSandbox() {
  const { json } = await call("POST", "/v1/sandbox");
  return {
    server: json.server_key.secret as string,
    client: json.client_key.secret as string,
    serverKeyId: json.server_key.id as string,
    project: json.project as { id: string; key: string },
  };
}
