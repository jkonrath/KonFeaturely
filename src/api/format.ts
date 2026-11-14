import type { apiKeys, environments, events, flagConfigs, flags, projects, sandboxes, webhookDeliveries, webhooks } from "@/db/schema";
import { iso } from "./time";

// Database rows -> the response shapes in openapi/konfeaturely.yaml.

export const formatSandbox = (s: typeof sandboxes.$inferSelect) => ({
  id: s.id,
  created_at: iso(s.createdAt),
  expires_at: iso(s.expiresAt),
});

export const formatApiKey = (k: typeof apiKeys.$inferSelect) => ({
  id: k.id,
  name: k.name,
  type: k.type,
  // Roles arrive with Phase 2's permissions step. Until then every server key can
  // do everything, which is the admin role.
  role: k.type === "server" ? ("admin" as const) : null,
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
  // Environment protection arrives in a later Phase 2 step; nothing is protected yet.
  protection: { enabled: false, allowed_roles: [] as string[] },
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

export const formatEvent = (e: typeof events.$inferSelect) => ({
  id: e.id,
  type: e.type,
  project_id: e.projectId,
  flag_id: e.flagId,
  environment_id: e.environmentId,
  // Every change so far comes from an API key. Dashboard users arrive with Phase 2's
  // auth step, along with the key's name here.
  actor: { type: "api_key" as const, id: e.actorKeyId, name: null },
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
