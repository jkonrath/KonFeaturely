import type { apiKeys, environments, events, flagConfigs, flags, invitations, members, projects, sandboxes, segments, users, webhookDeliveries, webhooks } from "@/db/schema";
import { keyRole } from "./auth";
import { iso } from "./time";

// Database rows -> the response shapes in openapi/konfeaturely.yaml.

export const formatSandbox = (s: typeof sandboxes.$inferSelect) => ({
  id: s.id,
  created_at: iso(s.createdAt),
  expires_at: s.claimedAt ? null : iso(s.expiresAt),
});

/** The slug a sandbox gets when it's created. */
export const defaultSlug = (id: string) => `sandbox-${id.slice(id.indexOf("_") + 1).toLowerCase()}`;

export const formatOrganization = (o: typeof sandboxes.$inferSelect) => ({
  id: o.id,
  slug: o.slug ?? defaultSlug(o.id),
  name: o.name,
  claimed: o.claimedAt !== null,
  claimed_at: iso(o.claimedAt),
  expires_at: o.claimedAt ? null : iso(o.expiresAt),
  created_at: iso(o.createdAt),
  updated_at: iso(o.updatedAt ?? o.createdAt),
});

export const formatMember = (m: typeof members.$inferSelect, u: typeof users.$inferSelect) => ({
  id: m.id,
  user: { id: u.id, email: u.email, name: u.name },
  role: m.role,
  created_at: iso(m.createdAt),
  updated_at: iso(m.updatedAt),
});

export function invitationStatus(i: typeof invitations.$inferSelect, now = Date.now()) {
  if (i.acceptedAt) return "accepted" as const;
  if (i.revokedAt) return "revoked" as const;
  return i.expiresAt.getTime() <= now ? ("expired" as const) : ("pending" as const);
}

export const formatInvitation = (i: typeof invitations.$inferSelect) => ({
  id: i.id,
  email: i.email,
  role: i.role,
  status: invitationStatus(i),
  invited_by: { type: i.inviterType, id: i.inviterId, name: i.inviterName },
  created_at: iso(i.createdAt),
  expires_at: iso(i.expiresAt),
  accepted_at: iso(i.acceptedAt),
  revoked_at: iso(i.revokedAt),
});

export const formatApiKey = (k: typeof apiKeys.$inferSelect) => ({
  id: k.id,
  name: k.name,
  type: k.type,
  role: keyRole(k),
  prefix: k.prefix,
  created_at: iso(k.createdAt),
  revoked_at: iso(k.revokedAt),
});

export const formatProject = (p: typeof projects.$inferSelect) => ({
  id: p.id,
  key: p.key,
  name: p.name,
  created_at: iso(p.createdAt),
  updated_at: iso(p.updatedAt),
});

export const formatEnvironment = (e: typeof environments.$inferSelect) => ({
  id: e.id,
  project_id: e.projectId,
  key: e.key,
  name: e.name,
  protection: { enabled: e.protected, allowed_roles: e.protected ? e.allowedRoles : [] },
  created_at: iso(e.createdAt),
  updated_at: iso(e.updatedAt),
});

export const formatFlag = (f: typeof flags.$inferSelect) => ({
  id: f.id,
  project_id: f.projectId,
  key: f.key,
  name: f.name,
  description: f.description,
  type: f.type,
  variations: f.variations.map((v) => ({ key: v.key, name: v.name ?? null, value: v.value })),
  tags: f.tags,
  archived: f.archivedAt !== null,
  archived_at: iso(f.archivedAt),
  created_at: iso(f.createdAt),
  updated_at: iso(f.updatedAt),
});

export const formatFlagConfig = (c: typeof flagConfigs.$inferSelect) => ({
  flag_id: c.flagId,
  environment_id: c.environmentId,
  enabled: c.enabled,
  default_variation: c.defaultVariation,
  off_variation: c.offVariation,
  rules: c.rules,
  rollout: c.rollout,
  updated_at: iso(c.updatedAt),
});

export const formatSegment = (s: typeof segments.$inferSelect) => ({
  id: s.id,
  project_id: s.projectId,
  key: s.key,
  name: s.name,
  description: s.description,
  included: s.included,
  excluded: s.excluded,
  match: s.match,
  conditions: s.conditions,
  created_at: iso(s.createdAt),
  updated_at: iso(s.updatedAt),
});

export const formatEvent = (e: typeof events.$inferSelect) => ({
  id: e.id,
  type: e.type,
  project_id: e.projectId,
  flag_id: e.flagId,
  environment_id: e.environmentId,
  // Rows written before Phase 2 have no actor columns; their actor is their key.
  actor: e.actorType ? { type: e.actorType, id: e.actorId, name: e.actorName } : { type: "api_key" as const, id: e.actorKeyId, name: null },
  actor_key_id: e.actorKeyId,
  diff: e.diff,
  created_at: iso(e.createdAt),
});

export const formatWebhook = (w: typeof webhooks.$inferSelect) => ({
  id: w.id,
  project_id: w.projectId,
  url: w.url,
  description: w.description,
  events: w.events,
  secret: w.secret,
  enabled: w.enabled,
  created_at: iso(w.createdAt),
  updated_at: iso(w.updatedAt),
});

export const formatDelivery = (d: typeof webhookDeliveries.$inferSelect) => ({
  id: d.id,
  webhook_id: d.webhookId,
  event_id: d.eventId,
  event_type: d.eventType,
  status: d.status,
  attempts: d.attempts,
  response_code: d.responseCode,
  created_at: iso(d.createdAt),
  last_attempt_at: iso(d.lastAttemptAt),
  next_attempt_at: iso(d.nextAttemptAt),
});
