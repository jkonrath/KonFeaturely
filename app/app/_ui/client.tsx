"use client";

import { useActionState, useEffect, useRef, useState, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import type { ActionState } from "../actions-state";
import { buttonClass, cx, type ButtonVariant } from "./ui";

type FormAction = (state: ActionState, form: FormData) => Promise<ActionState>;

/**
 * A form for a server action. Shows the action's error under the form, and
 * resets the inputs after a success when `resetOnSuccess` is set.
 */
export function ActionForm({
  action,
  children,
  className,
  resetOnSuccess,
  confirm,
}: {
  action: FormAction;
  children: ReactNode;
  className?: string;
  resetOnSuccess?: boolean;
  /** Asks before submitting, for destructive actions. */
  confirm?: string;
}) {
  const [state, formAction] = useActionState(action, { error: null, done: 0 });
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (resetOnSuccess && state.done) ref.current?.reset();
  }, [state.done, resetOnSuccess]);
  return (
    <form
      ref={ref}
      action={formAction}
      className={className}
      onSubmit={confirm ? (e) => (window.confirm(confirm) ? undefined : e.preventDefault()) : undefined}
    >
      {children}
      {state.secret && !state.error ? <SecretBox secret={state.secret} /> : null}
      {state.error ? (
        <p role="alert" className="mt-2 basis-full text-sm text-red-700">
          {state.error}
        </p>
      ) : null}
    </form>
  );
}

export function SubmitButton({ children, variant = "primary", size, className }: { children: ReactNode; variant?: ButtonVariant; size?: "sm" | "md"; className?: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className={cx(buttonClass(variant, size), className)}>
      {children}
    </button>
  );
}

/**
 * An on/off switch that submits its form. The new state goes in a hidden
 * `enabled` field, and the switch shows the new state while the action runs.
 */
export function ToggleSwitch({ enabled, label, disabled, title }: { enabled: boolean; label: string; disabled?: boolean; title?: string }) {
  const { pending, data } = useFormStatus();
  const shown = pending && data ? data.get("enabled") === "true" : enabled;
  return (
    <>
      <input type="hidden" name="enabled" value={String(!enabled)} />
      <button
        type="submit"
        role="switch"
        aria-checked={shown}
        aria-label={label}
        title={title}
        disabled={disabled || pending}
        className={cx(
          "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors",
          "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed",
          shown ? "bg-emerald-500" : "bg-zinc-300",
          disabled && "opacity-50",
        )}
      >
        <span className={cx("inline-block size-4 rounded-full bg-white shadow transition-transform", shown ? "translate-x-4.5" : "translate-x-0.5")} />
      </button>
    </>
  );
}

/** A value shown once, such as a new API key, with a copy button. */
export function SecretBox({ secret }: { secret: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div role="status" className="mt-3 basis-full rounded-md border border-emerald-200 bg-emerald-50 p-3 text-sm">
      <p className="font-medium text-emerald-900">Copy this key now. It won&apos;t be shown again.</p>
      <div className="mt-2 flex items-center gap-2">
        <code data-secret className="min-w-0 flex-1 truncate rounded border border-emerald-200 bg-white px-2 py-1.5 font-mono text-xs">
          {secret}
        </code>
        <button
          type="button"
          className={buttonClass("secondary", "sm")}
          onClick={() => navigator.clipboard?.writeText(secret).then(() => setCopied(true), () => undefined)}
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
    </div>
  );
}

/** Text that stays hidden until the viewer asks to see it, such as a signing secret. */
export function Reveal({ value }: { value: string }) {
  const [shown, setShown] = useState(false);
  return (
    <span className="inline-flex items-center gap-2">
      <code className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-xs">{shown ? value : "•".repeat(24)}</code>
      <button type="button" className={buttonClass("ghost", "sm")} onClick={() => setShown(!shown)}>
        {shown ? "Hide" : "Show"}
      </button>
    </span>
  );
}
