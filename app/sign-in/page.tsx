import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { signInMethods } from "@/auth/config";
import { currentUser, safeNext } from "@/auth/session";
import { SignInForm } from "./sign-in-form";

export const metadata: Metadata = { title: "Sign in · KonFeaturely" };
export const dynamic = "force-dynamic";

export default async function SignInPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const next = safeNext((await searchParams).next);
  if (await currentUser()) redirect(next);
  const methods = signInMethods();
  return (
    <main>
      <h1>Sign in to KonFeaturely</h1>
      <p>New here? Signing in creates your account. You can then claim a sandbox or start a new organization.</p>
      {methods.email || methods.github ? (
        <SignInForm next={next} email={methods.email} github={methods.github} />
      ) : (
        <p role="alert">Sign-in isn&apos;t set up on this deployment yet.</p>
      )}
    </main>
  );
}
