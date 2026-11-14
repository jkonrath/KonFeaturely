import { and, asc, eq, lte } from "drizzle-orm";
import { getDb } from "@/db/client";
import { events, webhookDeliveries, webhooks } from "@/db/schema";
import { runInBackground } from "@/api/background";
import { formatEvent } from "@/api/format";

export const MAX_ATTEMPTS = 5;
/** Wait after failed attempt 1, 2, 3, and 4. */
export const RETRY_DELAYS_MS = [60_000, 5 * 60_000, 30 * 60_000, 2 * 60 * 60_000];
const TIMEOUT_MS = 10_000;
/** While an attempt runs, its next_attempt_at is pushed out by this much so no one else picks it up. */
const LEASE_MS = 30_000;
const SWEEP_EVERY_MS = 30_000;

// Swappable so tests can stand in for the receiving server.
let send: typeof fetch = (...args) => fetch(...args);
export function setWebhookFetch(fn: typeof fetch) {
  send = fn;
}

async function hmacHex(secret: string, message: string) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return Buffer.from(sig).toString("hex");
}

/** The X-KonFeaturely-Signature header value: `t={unix seconds},v1={hex HMAC-SHA256 of "{t}.{body}"}`. */
export async function signature(secret: string, body: string, timestamp: number) {
  return `t=${timestamp},v1=${await hmacHex(secret, `${timestamp}.${body}`)}`;
}

/**
 * Makes one attempt at a pending delivery that's due. Claims it first with a
 * conditional update, so two instances never send the same attempt.
 */
export async function attemptDelivery(id: string) {
  const db = getDb();
  const now = Date.now();
  const [claimed] = await db
    .update(webhookDeliveries)
    .set({ nextAttemptAt: new Date(now + LEASE_MS) })
    .where(and(eq(webhookDeliveries.id, id), eq(webhookDeliveries.status, "pending"), lte(webhookDeliveries.nextAttemptAt, new Date(now))))
    .returning();
  if (!claimed) return;

  const [row] = await db
    .select({ hook: webhooks, event: events })
    .from(webhooks)
    .innerJoin(events, eq(events.id, claimed.eventId))
    .where(eq(webhooks.id, claimed.webhookId));

  // Disabled endpoints receive nothing, except test events.
  if (!row || (!row.hook.enabled && claimed.eventType !== "webhook.test")) {
    await db.update(webhookDeliveries).set({ status: "failed", nextAttemptAt: null }).where(eq(webhookDeliveries.id, id));
    return;
  }

  const body = JSON.stringify(formatEvent(row.event));
  let responseCode: number | null = null;
  try {
    const res = await send(row.hook.url, {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "KonFeaturely-Webhooks/1.0",
        "X-KonFeaturely-Signature": await signature(row.hook.secret, body, Math.floor(Date.now() / 1000)),
        "X-KonFeaturely-Delivery": claimed.id,
        "X-KonFeaturely-Event": row.event.type,
      },
      body,
    });
    responseCode = res.status;
    await res.body?.cancel();
  } catch {
    // Network error or timeout: no response code.
  }

  const attempts = claimed.attempts + 1;
  const finished = new Date();
  const succeeded = responseCode !== null && responseCode >= 200 && responseCode < 300;
  const retry = !succeeded && attempts < MAX_ATTEMPTS;
  await db
    .update(webhookDeliveries)
    .set({
      attempts,
      responseCode,
      lastAttemptAt: finished,
      status: succeeded ? "succeeded" : retry ? "pending" : "failed",
      nextAttemptAt: retry ? new Date(finished.getTime() + RETRY_DELAYS_MS[attempts - 1]) : null,
    })
    .where(eq(webhookDeliveries.id, id));
}

export async function attemptDeliveries(ids: string[]) {
  await Promise.all(ids.map((id) => attemptDelivery(id)));
}

/** Attempts deliveries whose retry time has come. */
export async function processDueDeliveries(limit = 20) {
  const due = await getDb()
    .select({ id: webhookDeliveries.id })
    .from(webhookDeliveries)
    .where(and(eq(webhookDeliveries.status, "pending"), lte(webhookDeliveries.nextAttemptAt, new Date())))
    .orderBy(asc(webhookDeliveries.nextAttemptAt))
    .limit(limit);
  await attemptDeliveries(due.map((d) => d.id));
}

let lastSweep = 0;
/**
 * Retries run off API traffic: after a request, at most every 30 seconds per
 * instance, due deliveries are attempted in the background. See
 * .claude/docs/webhooks-events.md for why there's no cron.
 */
export function sweepDueDeliveries() {
  const now = Date.now();
  if (now - lastSweep < SWEEP_EVERY_MS) return;
  lastSweep = now;
  runInBackground(() => processDueDeliveries());
}
