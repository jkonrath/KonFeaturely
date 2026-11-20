"use client";

import { useState, type FormEvent } from "react";

type Props = { next: string; email: boolean; github: boolean };

async function post(path: string, body: unknown) {
  const res = await fetch(`/api/auth${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(json?.message ?? "Something went wrong. Try again.");
  return json;
}

export function SignInForm({ next, email, github }: Props) {
  const [address, setAddress] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await task();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const sendLink = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await post("/sign-in/magic-link", { email: address, callbackURL: next });
      setSentTo(address);
    });
  };

  const withGitHub = () =>
    run(async () => {
      // If GitHub sign-in fails, come back here (not to the home page) and say why.
      const errorCallbackURL = `/sign-in?next=${encodeURIComponent(next)}`;
      const { url } = await post("/sign-in/social", { provider: "github", callbackURL: next, errorCallbackURL });
      window.location.assign(url);
    });

  if (sentTo) {
    return (
      <p role="status">
        Check your inbox. We sent a sign-in link to <strong>{sentTo}</strong>. It works once and expires in 15 minutes.
      </p>
    );
  }

  return (
    <div style={{ display: "grid", gap: 16, maxWidth: 360 }}>
      {github && (
        <button type="button" onClick={withGitHub} disabled={busy} style={{ padding: "8px 12px" }}>
          Continue with GitHub
        </button>
      )}
      {email && (
        <form onSubmit={sendLink} style={{ display: "grid", gap: 8 }}>
          <label htmlFor="email">Email address</label>
          <input id="email" type="email" required autoComplete="email" value={address} onChange={(e) => setAddress(e.target.value)} style={{ padding: 8 }} />
          <button type="submit" disabled={busy} style={{ padding: "8px 12px" }}>
            Email me a sign-in link
          </button>
        </form>
      )}
      {error && <p role="alert" style={{ color: "#b00020", margin: 0 }}>{error}</p>}
    </div>
  );
}
