import type { apiKeys, environments, flagConfigs, flags, projects, sandboxes } from "@/db/schema";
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
