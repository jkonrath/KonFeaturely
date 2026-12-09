import type { Rollout, Rule, Variation } from "@/db/schema";
import type { flagConfigs, flags, segments } from "@/db/schema";
import { newId } from "./ids";

// What every new sandbox starts with: a demo project, three environments, a
// segment, and four flags set up so that each evaluation reason shows up
// somewhere and one rule targets the segment.

type SeedFlag = {
  key: string;
  name: string;
  description: string;
  type: "boolean" | "string" | "number" | "json";
  variations: Variation[];
  tags: string[];
  // The production config. Staging copies it; development serves the first variation to everyone.
  production: { enabled: boolean; default: string; off: string; rules?: Omit<Rule, "id">[]; rollout?: Rollout };
};

const BOOLEAN: Variation[] = [
  { key: "on", name: "On", value: true },
  { key: "off", name: "Off", value: false },
];

const SEED_FLAGS: SeedFlag[] = [
  {
    key: "new-checkout",
    name: "New checkout",
    description: "The redesigned one-page checkout.",
    type: "boolean",
    variations: BOOLEAN,
    tags: ["checkout", "web"],
    production: {
      enabled: true,
      default: "off",
      off: "off",
      rules: [
        {
          description: "Internal staff",
          attribute: "email",
          operator: "ends_with",
          values: ["@konfeaturely.dev"],
          variation: "on",
          rollout: null,
        },
        {
          description: "Beta testers",
          attribute: null,
          operator: "in_segment",
          values: ["beta-testers"],
          variation: "on",
          rollout: null,
        },
      ],
      rollout: { bucket_by: "key", weights: [{ variation: "on", weight: 10 }, { variation: "off", weight: 90 }] },
    },
  },
  {
    key: "dark-mode",
    name: "Dark mode",
    description: "A dark color theme for the web app.",
    type: "boolean",
    variations: BOOLEAN,
    tags: ["ui"],
    production: { enabled: false, default: "on", off: "off" },
  },
  {
    key: "banner-text",
    name: "Banner text",
    description: "The message in the site-wide banner.",
    type: "string",
    variations: [
      { key: "holiday", name: "Holiday", value: "Free shipping through December 31" },
      { key: "default", name: "Default", value: "Welcome back" },
    ],
    tags: ["marketing"],
    production: {
      enabled: true,
      default: "default",
      off: "default",
      rules: [
        {
          description: "Shoppers in the US and Canada",
          attribute: "country",
          operator: "in",
          values: ["US", "CA"],
          variation: "holiday",
          rollout: null,
        },
      ],
    },
  },
  {
    key: "max-upload-mb",
    name: "Max upload size",
    description: "The largest file, in MB, a user can upload.",
    type: "number",
    variations: [
      { key: "small", name: "10 MB", value: 10 },
      { key: "large", name: "50 MB", value: 50 },
    ],
    tags: ["uploads"],
    production: {
      enabled: true,
      default: "small",
      off: "small",
      rules: [
        {
          description: "Pro and Enterprise plans",
          attribute: "plan",
          operator: "in",
          values: ["pro", "enterprise"],
          variation: "large",
          rollout: null,
        },
      ],
      rollout: { bucket_by: "key", weights: [{ variation: "small", weight: 50 }, { variation: "large", weight: 50 }] },
    },
  },
];

// The demo segment. new-checkout's second rule targets it in staging and production.
const SEED_SEGMENT = {
  key: "beta-testers",
  name: "Beta testers",
  description: "People who opted in to early features.",
  included: ["beta-user-1", "beta-user-2"],
  excluded: [] as string[],
  match: "all" as const,
  conditions: [{ attribute: "plan", operator: "in" as const, values: ["beta"] }],
};

const SEED_ENVIRONMENTS = [
  { key: "development", name: "Development" },
  { key: "staging", name: "Staging" },
  { key: "production", name: "Production" },
];

export const DEFAULT_ENVIRONMENTS = SEED_ENVIRONMENTS;

/** Rows for a new project's default environments. */
export function environmentRows(projectId: string, now: Date) {
  // A millisecond apart, so they list in this order.
  return SEED_ENVIRONMENTS.map((e, i) => {
    const at = new Date(now.getTime() + i);
    return { id: newId("env"), projectId, key: e.key, name: e.name, createdAt: at, updatedAt: at };
  });
}

/** Rows for the seeded demo project. Insert them in the order returned. */
export function demoProjectRows(sandboxId: string, now: Date) {
  const project = { id: newId("proj"), sandboxId, key: "demo", name: "Demo project", createdAt: now, updatedAt: now };
  const envs = environmentRows(project.id, now);
  const flagRows: (typeof flags.$inferInsert)[] = [];
  const configRows: (typeof flagConfigs.$inferInsert)[] = [];
  const segmentRows: (typeof segments.$inferInsert)[] = [{ id: newId("seg"), projectId: project.id, ...SEED_SEGMENT, createdAt: now, updatedAt: now }];

  for (const f of SEED_FLAGS) {
    const flagId = newId("flag");
    flagRows.push({
      id: flagId,
      projectId: project.id,
      key: f.key,
      name: f.name,
      description: f.description,
      type: f.type,
      variations: f.variations,
      tags: f.tags,
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
    });
    for (const env of envs) {
      if (env.key === "development") {
        configRows.push({
          flagId,
          environmentId: env.id,
          enabled: true,
          defaultVariation: f.variations[0].key,
          offVariation: f.variations[f.variations.length - 1].key,
          rules: [],
          rollout: null,
          updatedAt: now,
        });
        continue;
      }
      const p = f.production;
      configRows.push({
        flagId,
        environmentId: env.id,
        enabled: p.enabled,
        defaultVariation: p.default,
        offVariation: p.off,
        // Each environment gets its own rule IDs.
        rules: (p.rules ?? []).map((r) => ({ ...r, id: newId("rule") })),
        rollout: p.rollout ?? null,
        updatedAt: now,
      });
    }
  }

  return { project, environments: envs, segments: segmentRows, flags: flagRows, configs: configRows };
}

