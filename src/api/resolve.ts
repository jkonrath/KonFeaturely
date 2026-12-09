import { and, eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { environments, flags, projects, segments } from "@/db/schema";
import { ApiError } from "./errors";

// Path parameters accept an ID (proj_..., env_..., flag_...) or a key. Keys
// can't contain underscores, so the two never collide.

function notFound(what: string, ref: string, param: string): never {
  throw new ApiError("not_found_error", "resource_not_found", `No ${what} with ID or key "${ref}".`, param);
}

export async function findProject(sandboxId: string, ref: string, param = "project") {
  const byId = ref.startsWith("proj_");
  const [row] = await getDb()
    .select()
    .from(projects)
    .where(and(eq(projects.sandboxId, sandboxId), byId ? eq(projects.id, ref) : eq(projects.key, ref)))
    .limit(1);
  return row ?? notFound("project", ref, param);
}

export async function findEnvironment(projectId: string, ref: string, param = "environment") {
  const byId = ref.startsWith("env_");
  const [row] = await getDb()
    .select()
    .from(environments)
    .where(and(eq(environments.projectId, projectId), byId ? eq(environments.id, ref) : eq(environments.key, ref)))
    .limit(1);
  return row ?? notFound("environment", ref, param);
}

export async function findFlagOrNull(projectId: string, ref: string) {
  const byId = ref.startsWith("flag_");
  const [row] = await getDb()
    .select()
    .from(flags)
    .where(and(eq(flags.projectId, projectId), byId ? eq(flags.id, ref) : eq(flags.key, ref)))
    .limit(1);
  return row ?? null;
}

export async function findFlag(projectId: string, ref: string, param = "flag") {
  return (await findFlagOrNull(projectId, ref)) ?? notFound("flag", ref, param);
}

export async function findSegment(projectId: string, ref: string, param = "segment") {
  const byId = ref.startsWith("seg_");
  const [row] = await getDb()
    .select()
    .from(segments)
    .where(and(eq(segments.projectId, projectId), byId ? eq(segments.id, ref) : eq(segments.key, ref)))
    .limit(1);
  return row ?? notFound("segment", ref, param);
}

/** The keys of every segment in a project. */
export async function segmentKeys(projectId: string) {
  const rows = await getDb().select({ key: segments.key }).from(segments).where(eq(segments.projectId, projectId));
  return new Set(rows.map((r) => r.key));
}

/** A project's segments by key, for the evaluation engine. */
export async function segmentsByKey(projectId: string) {
  const rows = await getDb().select().from(segments).where(eq(segments.projectId, projectId));
  return new Map(rows.map((s) => [s.key, s]));
}

/** True when a write failed because of a UNIQUE index. */
export function isUniqueViolation(err: unknown): boolean {
  const text = String((err as { cause?: unknown })?.cause ?? err);
  return text.includes("UNIQUE constraint failed");
}
