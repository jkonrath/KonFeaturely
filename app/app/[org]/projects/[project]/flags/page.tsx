import type { Metadata } from "next";
import Link from "next/link";
import { requireMember } from "@/dashboard/context";
import { toggleFlag } from "../../../../actions";
import { ActionForm, ToggleSwitch } from "../../../../_ui/client";
import { Badge, Card, Code, Empty, Input, PageHeader, Table, buttonClass, cell, cx } from "../../../../_ui/ui";
import { loadConfigs, loadFlags, loadProject, lockReason } from "../data";
import { NewFlagForm } from "./new-flag-form";

export const metadata: Metadata = { title: "Flags · KonFeaturely" };

type Props = { params: Promise<{ org: string; project: string }>; searchParams: Promise<{ archived?: string; q?: string }> };

export default async function FlagsPage({ params, searchParams }: Props) {
  const { org, project } = await params;
  const { archived: archivedParam, q } = await searchParams;
  const archived = archivedParam === "true";
  const m = await requireMember(org);
  const { project: p, environments } = await loadProject(m.auth, project);
  const flags = await loadFlags(m.auth, project, { archived, q });
  const configs = await Promise.all(flags.data.map((f) => loadConfigs(m.auth, project, f.key, environments)));
  const base = `/app/${org}/projects/${project}/flags`;

  return (
    <div className="max-w-6xl space-y-6">
      <PageHeader
        title="Flags"
        description={
          <>
            {p.name} · <Code>{p.key}</Code>
          </>
        }
        actions={m.can("flags.write") ? <NewFlagForm org={org} project={project} /> : null}
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-md border border-zinc-300 bg-white p-0.5 text-sm">
          {[
            { label: "Active", href: base, on: !archived },
            { label: "Archived", href: `${base}?archived=true`, on: archived },
          ].map((t) => (
            <Link key={t.label} href={t.href} aria-current={t.on ? "page" : undefined} className={cx("rounded px-3 py-1", t.on ? "bg-zinc-900 text-white" : "text-zinc-700 hover:bg-zinc-100")}>
              {t.label}
            </Link>
          ))}
        </div>
        <form className="flex gap-2" role="search">
          {archived ? <input type="hidden" name="archived" value="true" /> : null}
          <Input name="q" defaultValue={q} placeholder="Search by key or name" aria-label="Search flags" className="w-64" />
          <button type="submit" className={buttonClass("secondary")}>
            Search
          </button>
        </form>
      </div>
      <Card>
        {flags.data.length === 0 ? (
          <Empty title={q ? "No flags match that search." : archived ? "No archived flags." : "No flags yet."}>
            {!q && !archived && m.can("flags.write") ? "Create one with New flag." : null}
          </Empty>
        ) : (
          <Table head={["Flag", "Type", ...environments.map((e) => e.name)]}>
            {flags.data.map((f, i) => (
              <tr key={f.id} className="hover:bg-zinc-50/60">
                <td className={cell}>
                  <Link href={`${base}/${f.key}`} className="font-medium text-indigo-700 hover:underline">
                    {f.name}
                  </Link>
                  <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                    <Code>{f.key}</Code>
                    {f.tags.map((t) => (
                      <Badge key={t}>{t}</Badge>
                    ))}
                  </div>
                </td>
                <td className={`${cell} text-zinc-600`}>{f.type}</td>
                {environments.map((e) => {
                  const config = configs[i].get(e.id);
                  if (!config) return <td key={e.id} className={cell} />;
                  const lock = archived ? "Archived flags can't be changed." : lockReason(m.member.role, e);
                  return (
                    <td key={e.id} className={cell}>
                      <ActionForm action={toggleFlag} className="flex items-center gap-2">
                        <input type="hidden" name="org" value={org} />
                        <input type="hidden" name="project" value={project} />
                        <input type="hidden" name="flag" value={f.key} />
                        <input type="hidden" name="environment" value={e.key} />
                        <ToggleSwitch enabled={config.enabled} label={`${f.name} in ${e.name}`} disabled={!!lock} title={lock ?? undefined} />
                        <span className="text-xs text-zinc-500">{config.enabled ? "On" : "Off"}</span>
                      </ActionForm>
                    </td>
                  );
                })}
              </tr>
            ))}
          </Table>
        )}
      </Card>
      {environments.some((e) => e.protection.enabled) ? (
        <p className="text-xs text-zinc-500">
          Protected:{" "}
          {environments
            .filter((e) => e.protection.enabled)
            .map((e) => e.name)
            .join(", ")}
          . <Link href={`/app/${org}/projects/${project}/environments`} className="underline">Manage environments</Link>
        </p>
      ) : null}
    </div>
  );
}
