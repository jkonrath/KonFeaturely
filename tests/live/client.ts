import { randomUUID } from "node:crypto";
import { expect } from "vitest";
import { checkResponse } from "../spec";

// HTTP client for the live contract suite. It talks to a deployed API over the
// network instead of calling the Hono app in process.

const raw = process.env.KONFEATURELY_BASE_URL;
if (!raw) {
  throw new Error("Set KONFEATURELY_BASE_URL to the API to test, such as https://konfeaturely.vercel.app or http://localhost:3000.");
}
export const BASE_URL = raw.replace(/\/+$/, "");

type Options = { key?: string | null; body?: unknown; headers?: Record<string, string> };

export async function call(method: string, path: string, opts: Options = {}) {
  const headers: Record<string, string> = { "User-Agent": "konfeaturely-live-tests", ...opts.headers };
  if (opts.key) headers.Authorization = `Bearer ${opts.key}`;
  let body: string | undefined;
  if (opts.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(opts.body);
  }
  const res = await fetch(BASE_URL + path, { method, headers, body, redirect: "manual" });
  const text = await res.clone().text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { res, status: res.status, json };
}

/** Calls the deployed API and checks the status and body against the spec. */
export async function contract(method: string, specPath: string, path: string, opts: Options = {}) {
  const result = await call(method, path, opts);
  const problems = await checkResponse(specPath, method, result.res.clone());
  expect(problems, `${method} ${path} -> ${result.status} ${JSON.stringify(result.json)}`).toEqual([]);
  return result;
}

/** A short random suffix so names and keys don't collide between runs. */
export const unique = () => randomUUID().slice(0, 8);
