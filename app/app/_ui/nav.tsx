"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cx } from "./ui";

/** The sidebar: the organization's projects, each with its pages. */
export function ProjectNav({ org, projects, admin }: { org: string; projects: { key: string; name: string }[]; admin: boolean }) {
  const path = usePathname();
  const base = `/app/${org}`;
  const item = (href: string, label: string, exact = false) => {
    const active = exact ? path === href : path === href || path.startsWith(`${href}/`);
    return (
      <Link
        href={href}
        aria-current={active ? "page" : undefined}
        className={cx("block rounded-md px-2.5 py-1.5 text-sm", active ? "bg-indigo-50 font-medium text-indigo-700" : "text-zinc-700 hover:bg-zinc-100")}
      >
        {label}
      </Link>
    );
  };
  return (
    <nav className="space-y-5 p-3" aria-label="Dashboard">
      <div>
        <p className="px-2.5 pb-1 text-xs font-medium tracking-wide text-zinc-500 uppercase">Projects</p>
        <ul className="space-y-3">
          {projects.map((p) => {
            const open = path.startsWith(`${base}/projects/${p.key}/`);
            return (
              <li key={p.key}>
                <Link href={`${base}/projects/${p.key}/flags`} className={cx("block truncate px-2.5 py-1 text-sm font-semibold", open ? "text-zinc-900" : "text-zinc-600 hover:text-zinc-900")}>
                  {p.name}
                </Link>
                {open ? (
                  <div className="mt-0.5 space-y-0.5 pl-2">
                    {item(`${base}/projects/${p.key}/flags`, "Flags")}
                    {item(`${base}/projects/${p.key}/segments`, "Segments")}
                    {item(`${base}/projects/${p.key}/environments`, "Environments")}
                    {admin ? item(`${base}/projects/${p.key}/webhooks`, "Webhooks") : null}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      </div>
      <div>
        <p className="px-2.5 pb-1 text-xs font-medium tracking-wide text-zinc-500 uppercase">Organization</p>
        {item(`${base}/projects`, "All projects", true)}
        {item(`${base}/members`, "Members")}
        {admin ? item(`${base}/api-keys`, "API keys") : null}
        {item(`${base}/audit-log`, "Audit log")}
        {item(`${base}/settings`, "Settings")}
      </div>
    </nav>
  );
}
