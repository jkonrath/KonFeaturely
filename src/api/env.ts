import type { ActorType, Role } from "@/db/schema";

export type Actor = { type: ActorType; id: string; name: string | null };

export type Auth = {
  sandboxId: string;
  /** The API key's ID, or the member's ID for a dashboard request. */
  keyId: string;
  /** Dashboard requests act like server keys. */
  keyType: "server" | "client";
  /** The server key's role, or the member's role (which can be `owner`) in the dashboard. Client keys have none. */
  role: Role | null;
  /** Who's making the request, for audit events. */
  actor: Actor;
};

export type AppEnv = {
  /**
   * Set only when the dashboard calls the app in process (`src/dashboard/api.ts`).
   * Requests from the network never have it, because the Next.js route passes no env.
   */
  Bindings: { dashboardAuth?: Auth };
  Variables: {
    requestId: string;
    auth: Auth;
  };
};
