import { and, asc, eq, inArray, isNull, lte, or } from "drizzle-orm";
import { getDb } from "@/db/client";
import {
  apiKeys,
  environments,
  events,
  flagConfigs,
  flags,
  idempotencyKeys,
  invitations,
  members,
  projects,
  sandboxes,
  segments,
  webhookDeliveries,
  webhooks,
} from "@/db/schema";
import { runInBackground } from "./background";

// How often each server instance looks for expired sandboxes, and how many it
// deletes per look. See .claude/docs/sandbox-cleanup.md.
export const CLEANUP_EVERY_MS = 60 * 60 * 1000;
export const CLEANUP_BATCH = 25;

/**
 * Deletes every row that belongs to one organization, then the organization
 * itself, in one batch. SQLite foreign keys aren't enforced, so each child
 * table is listed here. Users stay: they're global and may belong elsewhere.
 * Rate limit rows aren't listed; they're keyed by API key ID and pruned
 * within minutes anyway.
 */
async function deleteOrganization(id: string) {
  const db = getDb();
  const projectIds = db.select({ id: projects.id }).from(projects).where(eq(projects.sandboxId, id));
  const flagIds = db.select({ id: flags.id }).from(flags).where(inArray(flags.projectId, projectIds));
  const webhookIds = db.select({ id: webhooks.id }).from(webhooks).where(inArray(webhooks.projectId, projectIds));
  await db.batch([
    db.delete(flagConfigs).where(inArray(flagConfigs.flagId, flagIds)),
    db.delete(webhookDeliveries).where(inArray(webhookDeliveries.webhookId, webhookIds)),
    db.delete(webhooks).where(inArray(webhooks.projectId, projectIds)),
    // Rows from before Phase 2 have no sandbox_id, so match on the project too.
    db.delete(events).where(or(eq(events.sandboxId, id), inArray(events.projectId, projectIds))),
    db.delete(flags).where(inArray(flags.projectId, projectIds)),
    db.delete(segments).where(inArray(segments.projectId, projectIds)),
    db.delete(environments).where(inArray(environments.projectId, projectIds)),
    db.delete(projects).where(eq(projects.sandboxId, id)),
    db.delete(apiKeys).where(eq(apiKeys.sandboxId, id)),
    db.delete(invitations).where(eq(invitations.sandboxId, id)),
    db.delete(members).where(eq(members.sandboxId, id)),
    db.delete(idempotencyKeys).where(eq(idempotencyKeys.scope, `sbx:${id}`)),
    // Re-check that it's still unclaimed and expired, in case of a race.
    db.delete(sandboxes).where(and(eq(sandboxes.id, id), isNull(sandboxes.claimedAt), lte(sandboxes.expiresAt, new Date()))),
  ]);
}

/**
 * Deletes up to `limit` expired, unclaimed sandboxes and all of their data,
 * oldest first. Returns the IDs it deleted. Claimed organizations never expire.
 */
export async function deleteExpiredSandboxes(limit = CLEANUP_BATCH) {
  const expired = await getDb()
    .select({ id: sandboxes.id })
    .from(sandboxes)
    .where(and(isNull(sandboxes.claimedAt), lte(sandboxes.expiresAt, new Date())))
    .orderBy(asc(sandboxes.expiresAt))
    .limit(limit);
  for (const { id } of expired) await deleteOrganization(id);
  if (expired.length) console.log(`Deleted ${expired.length} expired sandbox(es).`);
  return expired.map((s) => s.id);
}

let lastCleanup = 0;
/**
 * Cleanup rides on API traffic, like webhook retries: after a request, at most
 * once an hour per instance, expired sandboxes are deleted in the background.
 * Off under Vitest, so tests that expire a sandbox on purpose keep it.
 */
export function sweepExpiredSandboxes() {
  if (process.env.VITEST) return;
  const now = Date.now();
  if (now - lastCleanup < CLEANUP_EVERY_MS) return;
  lastCleanup = now;
  runInBackground(() => deleteExpiredSandboxes());
}
