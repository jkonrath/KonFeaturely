import type { ActorType, KeyRole } from "@/db/schema";

export type Actor = { type: ActorType; id: string; name: string | null };

export type Auth = {
  sandboxId: string;
  keyId: string;
  keyType: "server" | "client";
  /** The server key's role. Client keys have none. */
  role: KeyRole | null;
  /** Who's making the request, for audit events. */
  actor: Actor;
};

export type AppEnv = {
  Variables: {
    requestId: string;
    auth: Auth;
  };
};
