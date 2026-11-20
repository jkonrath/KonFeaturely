"use client";

import { useActionState, useEffect, useRef, type ReactNode } from "react";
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
