"use client";

import { useActionState } from "react";
import { claimAction, createAction, type FormState } from "./actions";

const start: FormState = { error: null };
const field = { padding: 8 };
const stack = { display: "grid", gap: 8, maxWidth: 420 } as const;

function Problem({ state }: { state: FormState }) {
  return state.error ? <p role="alert" style={{ color: "#b00020", margin: 0 }}>{state.error}</p> : null;
}

export function ClaimForm() {
  const [state, action, pending] = useActionState(claimAction, start);
  return (
    <form action={action} style={stack}>
      <label htmlFor="server_key">Server key from your sandbox</label>
      <input id="server_key" name="server_key" required placeholder="kf_sk_..." autoComplete="off" style={field} />
      <label htmlFor="claim_name">Organization name (optional)</label>
      <input id="claim_name" name="name" maxLength={100} placeholder="Acme" style={field} />
      <button type="submit" disabled={pending} style={{ padding: "8px 12px" }}>
        Claim this sandbox
      </button>
      <Problem state={state} />
    </form>
  );
}

export function CreateForm() {
  const [state, action, pending] = useActionState(createAction, start);
  return (
    <form action={action} style={stack}>
      <label htmlFor="create_name">Organization name</label>
      <input id="create_name" name="name" required maxLength={100} placeholder="Acme" style={field} />
      <button type="submit" disabled={pending} style={{ padding: "8px 12px" }}>
        Create organization
      </button>
      <Problem state={state} />
    </form>
  );
}
