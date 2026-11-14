import { ApiError } from "@/api/errors";

// Blocks the obvious ways to point a webhook at private infrastructure. It
// doesn't resolve DNS, so a public name that points at a private address
// still gets through; that's acceptable for a demo that only sends POSTs.
const PRIVATE_V4 = [/^10\./, /^127\./, /^0\./, /^169\.254\./, /^192\.168\./, /^172\.(1[6-9]|2\d|3[01])\./, /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./];

function isPrivateHost(hostname: string) {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) return true;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return PRIVATE_V4.some((re) => re.test(host));
  if (host.includes(":")) return host === "::1" || host === "::" || /^(fc|fd|fe80)/.test(host) || host.startsWith("::ffff:");
  return false;
}

/** Throws a 422 invalid_webhook_url unless the URL is a public HTTPS URL. */
export function checkWebhookUrl(raw: string) {
  const url = new URL(raw);
  if (url.protocol !== "https:") {
    throw new ApiError("validation_error", "invalid_webhook_url", "The webhook URL must use HTTPS.", "url");
  }
  if (isPrivateHost(url.hostname)) {
    throw new ApiError("validation_error", "invalid_webhook_url", "The webhook URL must point to a public host, not localhost or a private address.", "url");
  }
}
