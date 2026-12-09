"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireMember } from "@/dashboard/context";
import { apiPath, callApi, type ApiResult } from "@/dashboard/api";
import {
  SUBSCRIBABLE_EVENTS,
  type ApiKey,
  type ApiKeyWithSecret,
  type Environment,
  type Flag,
  type FlagConfig,
  type FlagType,
  type Invitation,
  type Member,
  type Organization,
  type Project,
  type Rollout,
  type Rule,
  type Segment,
  type Variation,
  type Webhook,
  type WebhookDelivery,
} from "@/dashboard/types";
import type { ActionState } from "./actions-state";

// Every dashboard change is a call to the public API as the signed-in member
// (src/dashboard/api.ts). Each action checks membership itself, because a
// server action can be called without loading the page it's on.

const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();

async function member(form: FormData) {
  return requireMember(text(form, "org"));
}

function done(state: ActionState, result: ApiResult<unknown>, org: string): ActionState {
  if (!result.ok) return { error: result.error.message, done: state.done };
  revalidatePath(`/app/${org}`, "layout");
  return { error: null, done: state.done + 1 };
}

export async function createProject(state: ActionState, form: FormData): Promise<ActionState> {
  const m = await member(form);
  const result = await callApi<Project>(m.auth, "POST", "/v1/projects", { key: text(form, "key"), name: text(form, "name") });
  if (!result.ok) return { error: result.error.message, done: state.done };
  revalidatePath(`/app/${m.organization.id}`, "layout");
  redirect(`/app/${m.organization.id}/projects/${result.data.key}/flags`);
}

/**
 * Reads variations written one per line as `key = value`. Values are parsed for
 * the flag's type: numbers for number flags, JSON for json flags.
 */
function parseVariations(type: FlagType, raw: string): Variation[] | string {
  const lines = raw.split("\n").map((l) => l.trim()).filter(Boolean);
  const variations: Variation[] = [];
  for (const line of lines) {
    const eq = line.indexOf("=");
    if (eq < 1) return `Write each variation as key = value. This line doesn't have both: ${line}`;
    const key = line.slice(0, eq).trim();
    const rawValue = line.slice(eq + 1).trim();
    if (type === "number") {
      const n = Number(rawValue);
      if (rawValue === "" || Number.isNaN(n)) return `The value of ${key} must be a number.`;
      variations.push({ key, value: n });
    } else if (type === "json") {
      try {
        variations.push({ key, value: JSON.parse(rawValue) });
      } catch {
        return `The value of ${key} must be valid JSON.`;
      }
    } else if (type === "boolean") {
      if (rawValue !== "true" && rawValue !== "false") return `The value of ${key} must be true or false.`;
      variations.push({ key, value: rawValue === "true" });
    } else {
      variations.push({ key, value: rawValue });
    }
  }
  return variations;
}

const tagsOf = (raw: string) => raw.split(",").map((t) => t.trim()).filter(Boolean);

export async function createFlag(state: ActionState, form: FormData): Promise<ActionState> {
  const m = await member(form);
  const project = text(form, "project");
  const type = text(form, "type") as FlagType;
  const body: Record<string, unknown> = { key: text(form, "key"), name: text(form, "name"), type };
  const description = text(form, "description");
  if (description) body.description = description;
  const tags = tagsOf(text(form, "tags"));
  if (tags.length) body.tags = tags;
  const rawVariations = text(form, "variations");
  if (type !== "boolean" || rawVariations) {
    const variations = parseVariations(type, rawVariations);
    if (typeof variations === "string") return { error: variations, done: state.done };
    body.variations = variations;
  }
  const result = await callApi<Flag>(m.auth, "POST", apiPath(["projects", project, "flags"]), body);
  if (!result.ok) return { error: result.error.message, done: state.done };
  revalidatePath(`/app/${m.organization.id}`, "layout");
  redirect(`/app/${m.organization.id}/projects/${project}/flags/${result.data.key}`);
}

export async function updateFlag(state: ActionState, form: FormData): Promise<ActionState> {
  const m = await member(form);
  const type = text(form, "type") as FlagType;
  const variations = parseVariations(type, text(form, "variations"));
  if (typeof variations === "string") return { error: variations, done: state.done };
  const path = apiPath(["projects", text(form, "project"), "flags", text(form, "flag")]);
  // The text box has no room for display names, so keep the ones variations already have.
  const current = await callApi<Flag>(m.auth, "GET", path);
  if (current.ok) {
    const names = new Map(current.data.variations.map((v) => [v.key, v.name]));
    for (const v of variations) if (names.get(v.key)) v.name = names.get(v.key);
  }
  const body = { name: text(form, "name"), description: text(form, "description") || null, tags: tagsOf(text(form, "tags")), variations };
  const result = await callApi<Flag>(m.auth, "PATCH", path, body);
  return done(state, result, m.organization.id);
}

export async function setArchived(state: ActionState, form: FormData): Promise<ActionState> {
  const m = await member(form);
  const verb = form.get("archived") === "true" ? "archive" : "unarchive";
  const result = await callApi<Flag>(m.auth, "POST", apiPath(["projects", text(form, "project"), "flags", text(form, "flag"), verb]));
  return done(state, result, m.organization.id);
}

export async function toggleFlag(state: ActionState, form: FormData): Promise<ActionState> {
  const m = await member(form);
  const path = apiPath(["projects", text(form, "project"), "flags", text(form, "flag"), "environments", text(form, "environment"), "toggle"]);
  const result = await callApi<FlagConfig>(m.auth, "POST", path, { enabled: form.get("enabled") === "true" });
  return done(state, result, m.organization.id);
}

export type ConfigInput = {
  enabled: boolean;
  default_variation: string;
  off_variation: string;
  rules: Rule[];
  rollout: Rollout | null;
};

/** Saves a whole flag config from the editor. Called directly, not from a form. */
export async function saveConfig(org: string, project: string, flag: string, environment: string, config: ConfigInput) {
  const m = await requireMember(org);
  const path = apiPath(["projects", project, "flags", flag, "environments", environment]);
  const result = await callApi<FlagConfig>(m.auth, "PUT", path, config);
  if (!result.ok) return { ok: false as const, error: result.error.message, param: result.error.param };
  revalidatePath(`/app/${org}`, "layout");
  return { ok: true as const, config: result.data };
}

export async function createEnvironment(state: ActionState, form: FormData): Promise<ActionState> {
  const m = await member(form);
  const result = await callApi<Environment>(m.auth, "POST", apiPath(["projects", text(form, "project"), "environments"]), {
    key: text(form, "key"),
    name: text(form, "name"),
  });
  return done(state, result, m.organization.id);
}

export async function renameEnvironment(state: ActionState, form: FormData): Promise<ActionState> {
  const m = await member(form);
  const path = apiPath(["projects", text(form, "project"), "environments", text(form, "environment")]);
  const result = await callApi<Environment>(m.auth, "PATCH", path, { name: text(form, "name") });
  return done(state, result, m.organization.id);
}

export async function deleteEnvironment(state: ActionState, form: FormData): Promise<ActionState> {
  const m = await member(form);
  const path = apiPath(["projects", text(form, "project"), "environments", text(form, "environment")]);
  const result = await callApi<null>(m.auth, "DELETE", path);
  return done(state, result, m.organization.id);
}

export async function setProtection(state: ActionState, form: FormData): Promise<ActionState> {
  const m = await member(form);
  const enabled = form.get("protected") === "on";
  const allowed = enabled ? (["admin", "editor"] as const).filter((r) => form.get(`allow_${r}`) === "on") : [];
  const path = apiPath(["projects", text(form, "project"), "environments", text(form, "environment"), "protection"]);
  const result = await callApi<Environment>(m.auth, "PUT", path, { enabled, allowed_roles: allowed });
  return done(state, result, m.organization.id);
}

// Organization-wide pages: API keys, members, invitations, settings.

export async function createApiKey(state: ActionState, form: FormData): Promise<ActionState> {
  const m = await member(form);
  const type = text(form, "type") as "server" | "client";
  const body: Record<string, unknown> = { type };
  if (text(form, "name")) body.name = text(form, "name");
  if (type === "server") body.role = text(form, "role") || "admin";
  const result = await callApi<ApiKeyWithSecret>(m.auth, "POST", "/v1/api-keys", body);
  const next = done(state, result, m.organization.id);
  return result.ok ? { ...next, secret: result.data.secret } : next;
}

export async function revokeApiKey(state: ActionState, form: FormData): Promise<ActionState> {
  const m = await member(form);
  const result = await callApi<ApiKey>(m.auth, "DELETE", apiPath(["api-keys", text(form, "key")]));
  return done(state, result, m.organization.id);
}

export async function inviteMember(state: ActionState, form: FormData): Promise<ActionState> {
  const m = await member(form);
  const result = await callApi<Invitation>(m.auth, "POST", "/v1/invitations", { email: text(form, "email"), role: text(form, "role") });
  return done(state, result, m.organization.id);
}

export async function revokeInvitation(state: ActionState, form: FormData): Promise<ActionState> {
  const m = await member(form);
  const result = await callApi<Invitation>(m.auth, "DELETE", apiPath(["invitations", text(form, "invitation")]));
  return done(state, result, m.organization.id);
}

export async function changeRole(state: ActionState, form: FormData): Promise<ActionState> {
  const m = await member(form);
  const result = await callApi<Member>(m.auth, "PATCH", apiPath(["members", text(form, "member")]), { role: text(form, "role") });
  return done(state, result, m.organization.id);
}

export async function removeMember(state: ActionState, form: FormData): Promise<ActionState> {
  const m = await member(form);
  const target = text(form, "member");
  const result = await callApi<null>(m.auth, "DELETE", apiPath(["members", target]));
  if (result.ok && target === m.member.id) redirect("/app");
  return done(state, result, m.organization.id);
}

export async function updateOrganization(state: ActionState, form: FormData): Promise<ActionState> {
  const m = await member(form);
  const result = await callApi<Organization>(m.auth, "PATCH", "/v1/organization", { name: text(form, "name"), slug: text(form, "slug") });
  return done(state, result, m.organization.id);
}

// Segments, per project.

export async function createSegment(state: ActionState, form: FormData): Promise<ActionState> {
  const m = await member(form);
  const project = text(form, "project");
  const body: Record<string, unknown> = { key: text(form, "key"), name: text(form, "name") };
  if (text(form, "description")) body.description = text(form, "description");
  const result = await callApi<Segment>(m.auth, "POST", apiPath(["projects", project, "segments"]), body);
  if (!result.ok) return { error: result.error.message, done: state.done };
  revalidatePath(`/app/${m.organization.id}`, "layout");
  redirect(`/app/${m.organization.id}/projects/${project}/segments/${result.data.key}`);
}

export type SegmentInput = Pick<Segment, "name" | "description" | "included" | "excluded" | "match" | "conditions">;

/** Saves a segment from the segment editor. Called directly, not from a form. */
export async function saveSegment(org: string, project: string, segment: string, input: SegmentInput) {
  const m = await requireMember(org);
  const result = await callApi<Segment>(m.auth, "PATCH", apiPath(["projects", project, "segments", segment]), input);
  if (!result.ok) return { ok: false as const, error: result.error.message };
  revalidatePath(`/app/${org}`, "layout");
  return { ok: true as const, segment: result.data };
}

export async function deleteSegment(state: ActionState, form: FormData): Promise<ActionState> {
  const m = await member(form);
  const project = text(form, "project");
  const result = await callApi<null>(m.auth, "DELETE", apiPath(["projects", project, "segments", text(form, "segment")]));
  if (!result.ok) return { error: result.error.message, done: state.done };
  revalidatePath(`/app/${m.organization.id}`, "layout");
  redirect(`/app/${m.organization.id}/projects/${project}/segments`);
}

// Webhooks, per project.

const eventsOf = (form: FormData) => SUBSCRIBABLE_EVENTS.filter((e) => form.get(`event_${e}`) === "on");

export async function createWebhook(state: ActionState, form: FormData): Promise<ActionState> {
  const m = await member(form);
  const project = text(form, "project");
  const body: Record<string, unknown> = { url: text(form, "url"), events: eventsOf(form) };
  if (text(form, "description")) body.description = text(form, "description");
  const result = await callApi<Webhook>(m.auth, "POST", apiPath(["projects", project, "webhooks"]), body);
  if (!result.ok) return { error: result.error.message, done: state.done };
  revalidatePath(`/app/${m.organization.id}`, "layout");
  redirect(`/app/${m.organization.id}/projects/${project}/webhooks/${result.data.id}`);
}

export async function updateWebhook(state: ActionState, form: FormData): Promise<ActionState> {
  const m = await member(form);
  const path = apiPath(["projects", text(form, "project"), "webhooks", text(form, "webhook")]);
  const result = await callApi<Webhook>(m.auth, "PATCH", path, {
    url: text(form, "url"),
    description: text(form, "description") || null,
    events: eventsOf(form),
    enabled: form.get("enabled") === "on",
  });
  return done(state, result, m.organization.id);
}

export async function deleteWebhook(state: ActionState, form: FormData): Promise<ActionState> {
  const m = await member(form);
  const project = text(form, "project");
  const result = await callApi<null>(m.auth, "DELETE", apiPath(["projects", project, "webhooks", text(form, "webhook")]));
  if (!result.ok) return { error: result.error.message, done: state.done };
  revalidatePath(`/app/${m.organization.id}`, "layout");
  redirect(`/app/${m.organization.id}/projects/${project}/webhooks`);
}

export async function testWebhook(state: ActionState, form: FormData): Promise<ActionState> {
  const m = await member(form);
  const result = await callApi<WebhookDelivery>(m.auth, "POST", apiPath(["projects", text(form, "project"), "webhooks", text(form, "webhook"), "test"]));
  return done(state, result, m.organization.id);
}

export async function retryDelivery(state: ActionState, form: FormData): Promise<ActionState> {
  const m = await member(form);
  const path = apiPath(["projects", text(form, "project"), "webhooks", text(form, "webhook"), "deliveries", text(form, "delivery"), "retry"]);
  const result = await callApi<WebhookDelivery>(m.auth, "POST", path);
  return done(state, result, m.organization.id);
}
