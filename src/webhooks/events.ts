import { and, eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { events, webhookDeliveries, webhooks, type EventDiff, type EventType } from "@/db/schema";
import { runInBackground } from "@/api/background";
import type { Auth } from "@/api/env";
import { newId } from "@/api/ids";
import { attemptDeliveries } from "./deliver";

type EventInput = {
  /** Null for organization-wide events, such as member.updated. */
  projectId: string | null;
  type: EventType;
  flagId?: string | null;
  environmentId?: string | null;
  diff: EventDiff;
};

/**
 * Builds an event row for a change made by the request's caller. Insert it in
 * the same batch as the change it records.
 */
export function newEvent(by: Pick<Auth, "sandboxId" | "actor">, input: EventInput): typeof events.$inferSelect {
  return {
    id: newId("evt"),
    sandboxId: by.sandboxId,
    projectId: input.projectId,
    type: input.type,
    flagId: input.flagId ?? null,
    environmentId: input.environmentId ?? null,
    actorType: by.actor.type,
    actorId: by.actor.id,
    actorName: by.actor.name,
    actorKeyId: by.actor.type === "api_key" ? by.actor.id : null,
    diff: input.diff,
    createdAt: new Date(),
  };
}

/**
 * The fields that differ between two formatted resources, as `{ before, after }`.
 * Returns null when nothing but the ignored fields changed.
 */
export function diffOf(before: Record<string, unknown>, after: Record<string, unknown>, ignore = ["updated_at"]): EventDiff | null {
  const diff: EventDiff = { before: {}, after: {} };
  for (const field of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (ignore.includes(field) || JSON.stringify(before[field]) === JSON.stringify(after[field])) continue;
    diff.before![field] = before[field];
    diff.after![field] = after[field];
  }
  return Object.keys(diff.after!).length ? diff : null;
}

/**
 * Queues a delivery of each event to every enabled webhook in its project that
 * subscribes to the event's type, then sends them after the response.
 */
export async function publish(...rows: (typeof events.$inferSelect)[]) {
  rows = rows.filter((r) => r.projectId && r.type.startsWith("flag."));
  if (!rows.length) return;
  const db = getDb();
  const hooks = await db
    .select({ id: webhooks.id, events: webhooks.events })
    .from(webhooks)
    .where(and(eq(webhooks.projectId, rows[0].projectId!), eq(webhooks.enabled, true)));
  const now = new Date();
  const deliveries = rows.flatMap((event) =>
    hooks
      .filter((hook) => event.type !== "webhook.test" && (hook.events as string[]).includes(event.type))
      .map((hook) => ({
        id: newId("whd"),
        webhookId: hook.id,
        eventId: event.id,
        eventType: event.type,
        status: "pending" as const,
        attempts: 0,
        responseCode: null,
        createdAt: now,
        lastAttemptAt: null,
        nextAttemptAt: now,
      })),
  );
  if (!deliveries.length) return;
  await db.insert(webhookDeliveries).values(deliveries);
  runInBackground(() => attemptDeliveries(deliveries.map((d) => d.id)));
}
