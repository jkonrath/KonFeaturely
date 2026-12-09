import type { Auth } from "@/api/env";
import { checkConfigChange } from "@/auth/permissions";
import { apiPath, getOrThrow } from "@/dashboard/api";
import type { Environment, Flag, FlagConfig, List, Project, Role, Segment } from "@/dashboard/types";

// Reads shared by the project pages. Each is one or more in-process API calls.

export async function loadProject(auth: Auth, project: string) {
  const [p, envs] = await Promise.all([
    getOrThrow<Project>(auth, apiPath(["projects", project])),
    getOrThrow<List<Environment>>(auth, apiPath(["projects", project, "environments"], { limit: 100 })),
  ]);
  return { project: p, environments: envs.data };
}

/** Every flag config of a flag, keyed by environment ID. */
export async function loadConfigs(auth: Auth, project: string, flag: string, environments: Environment[]) {
  const configs = await Promise.all(
    environments.map((e) => getOrThrow<FlagConfig>(auth, apiPath(["projects", project, "flags", flag, "environments", e.key]))),
  );
  return new Map(configs.map((c) => [c.environment_id, c]));
}

export async function loadFlags(auth: Auth, project: string, query: { archived?: boolean; q?: string }) {
  return getOrThrow<List<Flag>>(auth, apiPath(["projects", project, "flags"], { limit: 100, archived: query.archived || undefined, q: query.q || undefined }));
}

export async function loadSegments(auth: Auth, project: string) {
  return (await getOrThrow<List<Segment>>(auth, apiPath(["projects", project, "segments"], { limit: 100 }))).data;
}

/** Where a segment is used: each flag and environment whose rules name it. */
export async function segmentUsage(auth: Auth, project: string, segmentKey: string, environments: Environment[]) {
  const flags = await loadFlags(auth, project, {});
  const archived = await loadFlags(auth, project, { archived: true });
  const all = [...flags.data, ...archived.data];
  const configs = await Promise.all(all.map((f) => loadConfigs(auth, project, f.key, environments).then((c) => ({ flag: f, configs: c }))));
  const uses: { flag: Flag; environment: Environment }[] = [];
  for (const { flag, configs: byEnv } of configs) {
    for (const env of environments) {
      const rules = byEnv.get(env.id)?.rules ?? [];
      const named = rules.some((r) => (r.operator === "in_segment" || r.operator === "not_in_segment") && r.values.includes(segmentKey));
      if (named) uses.push({ flag, environment: env });
    }
  }
  return uses;
}

/** Why a member can't change configs in an environment, or null if they can. */
export function lockReason(role: Role, env: Environment) {
  const result = checkConfigChange(role, { protected: env.protection.enabled, allowedRoles: env.protection.allowed_roles });
  if (result === "role") return "Your role can't change flag configs.";
  if (result === "protected") return `${env.name} is protected. Your role can't change it.`;
  return null;
}
