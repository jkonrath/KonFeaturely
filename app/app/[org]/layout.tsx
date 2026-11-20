import Link from "next/link";
import type { ReactNode } from "react";
import { listMemberships } from "@/auth/accounts";
import { signOut } from "@/auth/session";
import { getOrThrow } from "@/dashboard/api";
import { requireMember } from "@/dashboard/context";
import type { List, Project } from "@/dashboard/types";
import { ProjectNav } from "../_ui/nav";
import { Badge } from "../_ui/ui";

export const dynamic = "force-dynamic";

export default async function OrganizationLayout({ children, params }: { children: ReactNode; params: Promise<{ org: string }> }) {
  const { org } = await params;
  const m = await requireMember(org);
  const [memberships, projects] = await Promise.all([listMemberships(m.user.id), getOrThrow<List<Project>>(m.auth, "/v1/projects?limit=100")]);

  return (
    <div className="flex min-h-screen flex-col bg-zinc-50">
      <header className="flex h-14 items-center gap-4 border-b border-zinc-200 bg-white px-4">
        <Link href="/app" className="flex items-center gap-2 font-semibold">
          <span className="grid size-7 place-items-center rounded-md bg-indigo-600 text-sm text-white">K</span>
          <span className="hidden sm:inline">KonFeaturely</span>
        </Link>
        <span className="text-zinc-300">/</span>
        <details className="relative">
          <summary className="flex cursor-pointer list-none items-center gap-2 rounded-md px-2 py-1 text-sm font-medium hover:bg-zinc-100">
            {m.organization.name}
            <Badge>{m.member.role}</Badge>
            <span aria-hidden className="text-zinc-400">▾</span>
          </summary>
          <div className="absolute left-0 z-20 mt-1 w-72 rounded-md border border-zinc-200 bg-white p-1 shadow-lg">
            <p className="px-2 py-1 text-xs font-medium text-zinc-500">Organizations</p>
            {memberships.map(({ organization, member }) => (
              <Link
                key={organization.id}
                href={`/app/${organization.id}`}
                className="flex items-center justify-between rounded px-2 py-1.5 text-sm hover:bg-zinc-100"
                aria-current={organization.id === org ? "page" : undefined}
              >
                <span className={organization.id === org ? "font-semibold" : undefined}>{organization.name}</span>
                <span className="text-xs text-zinc-500">{member.role}</span>
              </Link>
            ))}
            <div className="my-1 border-t border-zinc-200" />
            <Link href="/welcome?new" className="block rounded px-2 py-1.5 text-sm text-indigo-700 hover:bg-zinc-100">
              Add an organization
            </Link>
          </div>
        </details>
        <div className="ml-auto flex items-center gap-3 text-sm">
          <span className="hidden text-zinc-500 md:inline">{m.user.email}</span>
          <form action={signOut}>
            <button type="submit" className="rounded-md px-2 py-1 text-zinc-700 hover:bg-zinc-100">
              Sign out
            </button>
          </form>
        </div>
      </header>
      <div className="flex flex-1 flex-col md:flex-row">
        <aside className="border-b border-zinc-200 bg-white md:w-60 md:shrink-0 md:border-r md:border-b-0">
          <ProjectNav org={org} projects={projects.data.map((p) => ({ key: p.key, name: p.name }))} admin={m.can("api_keys.manage")} />
        </aside>
        <main className="min-w-0 flex-1 px-4 py-6 md:px-8">{children}</main>
      </div>
    </div>
  );
}
