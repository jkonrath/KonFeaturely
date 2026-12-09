import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";

// Mirrors the ErrorType and ErrorCode enums in openapi/konfeaturely.yaml.
export type ErrorType =
  | "invalid_request_error"
  | "authentication_error"
  | "permission_error"
  | "not_found_error"
  | "conflict_error"
  | "validation_error"
  | "rate_limit_error"
  | "api_error";

export type ErrorCode =
  | "invalid_json"
  | "invalid_parameter"
  | "missing_parameter"
  | "missing_api_key"
  | "invalid_api_key"
  | "revoked_api_key"
  | "sandbox_expired"
  | "client_key_not_allowed"
  | "insufficient_role"
  | "environment_protected"
  | "resource_not_found"
  | "key_already_exists"
  | "slug_already_exists"
  | "already_a_member"
  | "invitation_already_pending"
  | "invitation_not_pending"
  | "organization_not_claimed"
  | "last_server_key"
  | "last_environment"
  | "last_owner"
  | "variation_in_use"
  | "segment_in_use"
  | "idempotency_key_in_use"
  | "unknown_variation"
  | "unknown_segment"
  | "invalid_variations"
  | "invalid_rollout_weights"
  | "invalid_rule"
  | "invalid_webhook_url"
  | "role_not_allowed"
  | "idempotency_key_mismatch"
  | "rate_limit_exceeded"
  | "internal_error";

const STATUS_BY_TYPE: Record<ErrorType, ContentfulStatusCode> = {
  invalid_request_error: 400,
  authentication_error: 401,
  permission_error: 403,
  not_found_error: 404,
  conflict_error: 409,
  validation_error: 422,
  rate_limit_error: 429,
  api_error: 500,
};

/** Throw this from a handler to send a documented error response. */
export class ApiError extends Error {
  constructor(
    readonly type: ErrorType,
    readonly code: ErrorCode,
    message: string,
    readonly param: string | null = null,
  ) {
    super(message);
    this.name = "ApiError";
  }

  get status(): ContentfulStatusCode {
    return STATUS_BY_TYPE[this.type];
  }
}

export function errorResponse(c: Context, err: ApiError) {
  return c.json(
    {
      error: {
        type: err.type,
        code: err.code,
        message: err.message,
        param: err.param,
        request_id: c.get("requestId") ?? "req_unknown",
      },
    },
    err.status,
  );
}
