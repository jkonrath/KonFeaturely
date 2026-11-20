import { app } from "@/api/app";
import type { Auth } from "@/api/env";
import type { ApiErrorBody } from "./types";

export type ApiResult<T> = { ok: true; status: number; data: T } | { ok: false; status: number; error: ApiErrorBody };

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/**
 * Calls the public API in process, as a signed-in member. Every dashboard read
 * and write goes through here, so the dashboard gets the API's validation,
 * permission checks, audit events, and webhooks for free, and can't drift
 * from what API keys are allowed to do.
 *
 * The member's auth rides in Hono's `env`, which network requests can't set;
 * see `authenticate` in src/api/auth.ts.
 */
export async function callApi<T>(auth: Auth, method: Method, path: string, body?: unknown): Promise<ApiResult<T>> {
  const res = await app.request(
    path,
    {
      method,
      headers: body === undefined ? {} : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    { dashboardAuth: auth },
  );
  const json = res.status === 204 ? null : await res.json().catch(() => null);
  if (res.ok) return { ok: true, status: res.status, data: json as T };
  const error = (json as { error?: ApiErrorBody } | null)?.error ?? {
    type: "api_error",
    code: "internal_error",
    message: "Something went wrong on our side.",
    param: null,
    request_id: res.headers.get("X-Request-Id") ?? "req_unknown",
  };
  return { ok: false, status: res.status, error };
}

/** Like callApi, but throws when the call fails. For reads a page can't render without. */
export async function getOrThrow<T>(auth: Auth, path: string): Promise<T> {
  const result = await callApi<T>(auth, "GET", path);
  if (!result.ok) throw new DashboardApiError(result.status, result.error);
  return result.data;
}

export class DashboardApiError extends Error {
  constructor(
    readonly status: number,
    readonly body: ApiErrorBody,
  ) {
    super(`${body.code}: ${body.message}`);
    this.name = "DashboardApiError";
  }
}

/** Builds a path with URL-encoded segments and an optional query string. */
export function apiPath(segments: (string | number)[], query?: Record<string, string | number | boolean | undefined>) {
  const path = "/v1/" + segments.map((s) => encodeURIComponent(String(s))).join("/");
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined) params.set(k, String(v));
  const qs = params.toString();
  return qs ? `${path}?${qs}` : path;
}
