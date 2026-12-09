import type { Role } from "@/db/schema";

// The one place that decides who can do what. The API calls it with the API
// key's role, and the dashboard will call it with the signed-in member's role.
// It must match the "Roles and permissions" table in openapi/konfeaturely.yaml.

export type { Role };

export type Action =
  | "read" // the organization, members, projects, environments, flags, configs, events
  | "flags.write" // create, change, archive, and unarchive flags
  | "segments.write" // create, change, and delete segments (protection is checked separately)
  | "configs.write" // change flag configs (protection is checked separately)
  | "projects.manage" // create, change, and delete projects
  | "environments.manage" // create, change, and delete environments
  | "environments.protect"
  | "webhooks.manage" // includes reading webhooks, their secrets, and deliveries
  | "api_keys.manage" // includes listing keys
  | "invitations.manage" // includes listing invitations
  | "members.manage" // change or remove members who aren't owners
  | "organization.update"
  | "owners.manage" // make someone an owner, or change or remove an owner
  | "organization.delete";

const RANK: Record<Role, number> = { viewer: 0, editor: 1, admin: 2, owner: 3 };

const MINIMUM: Record<Action, Role> = {
  read: "viewer",
  "flags.write": "editor",
  "segments.write": "editor",
  "configs.write": "editor",
  "projects.manage": "admin",
  "environments.manage": "admin",
  "environments.protect": "admin",
  "webhooks.manage": "admin",
  "api_keys.manage": "admin",
  "invitations.manage": "admin",
  "members.manage": "admin",
  "organization.update": "admin",
  "owners.manage": "owner",
  "organization.delete": "owner",
};

/** Whether a role can take an action. */
export function can(role: Role, action: Action): boolean {
  return RANK[role] >= RANK[MINIMUM[action]];
}

/** The lowest role that can take an action, for error messages. */
export function minimumRole(action: Action): Role {
  return MINIMUM[action];
}

export type Protection = { protected: boolean; allowedRoles: readonly ("admin" | "editor")[] };

/**
 * Whether a role can change flag configs in an environment. Returns "role" when
 * the role can't change configs anywhere, and "protected" when only the
 * environment's protection stands in the way.
 */
export function checkConfigChange(role: Role, env: Protection): true | "role" | "protected" {
  if (!can(role, "configs.write")) return "role";
  if (!env.protected || role === "owner") return true;
  return (env.allowedRoles as readonly Role[]).includes(role) ? true : "protected";
}
