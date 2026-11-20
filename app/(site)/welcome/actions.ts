"use server";

import { redirect } from "next/navigation";
import { claimSandbox, createOrganization } from "@/auth/accounts";
import { requireUser } from "@/auth/session";

export type FormState = { error: string | null };

export async function claimAction(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser("/welcome");
  const result = await claimSandbox(user, String(form.get("server_key") ?? ""), String(form.get("name") ?? ""));
  if (!result.ok) return { error: result.message };
  redirect("/app");
}

export async function createAction(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser("/welcome");
  const result = await createOrganization(user, String(form.get("name") ?? ""));
  if (!result.ok) return { error: result.message };
  redirect("/app");
}
