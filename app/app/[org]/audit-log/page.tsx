import type { Metadata } from "next";
import Link from "next/link";
import { apiPath, getOrThrow } from "@/dashboard/api";
import { requireMember } from "@/dashboard/context";
import type { AuditEvent, List, Project } from "@/dashboard/types";
import { Badge, Card, Code, Empty, PageHeader, Select, Table, buttonClass, cell, valueText as text, when } from "../../_ui/ui";

export const metadata: Metadata = { title: "Audit log · KonFeaturely" };

const TYPES = [
  "flag.created",
  "flag.updated",
  "flag.archived",
  "flag.config.updated",
  "environment.protection.updated",
  "organization.updated",
  "organization.claimed",
  "member.added",
  "member.updated",
  "member.removed",
  "invitation.created",
  "invitation.revoked",
  "api_key.created",
  "api_key.revoked",
];

type Search = { type?: string; project?: string; actor_type?: string; cursor?: string };

/** The fields an event changed, as `field: before → after`. */
function changes(e: AuditEvent) {
  const { before, after } = e.diff;
  const valueText = (v: unknown) => (v === undefined ? "—" : text(v));
  if (!before && after) return Object.entries(after).filter(([k]) => k !== "id").map(([k, v]) => `${k}: ${valueText(v)}`);
  if (before && !after) return Object.entries(before).filter(([k]) => k !== "id").map(([k, v]) => `${k}: ${valueText(v)}`);
  return Object.keys(after ?? {})
    .filter((k) => k !== "id")
    .map((k) => `${k}: ${valueText(before?.[k])} → ${valueText(after?.[k])}`);
}

export default async function AuditLogPage({ params, searchParams }: { params: Promise<{ org: string }>; searchParams: Promise<Search> }) {
  const { org } = await params;
  const search = await searchParams;
  const m = await requireMember(org);
  const [events, projects] = await Promise.all([
    getOrThrow<List<AuditEvent>>(
      m.auth,
      apiPath(["audit-log"], { limit: 50, type: search.type || undefined, project: search.project || undefined, actor_type: search.actor_type || undefined, cursor: search.cursor }),
    ),
    getOrThrow<List<Project>>(m.auth, "/v1/projects?limit=100"),
  ]);
  const projectName = new Map(projects.data.map((p) => [p.id, p.name]));
  const older = events.next_cursor ? `?${new URLSearchParams({ ...search, cursor: events.next_cursor } as Record<string, string>)}` : null;

  return (
    <div className="max-w-6xl space-y-6">
      <PageHeader title="Audit log" description="Every change in the organization, newest first, from the dashboard and from API keys." />
      <form className="flex flex-wrap items-end gap-3">
        <div className="w-64">
          <Select name="type" defaultValue={search.type ?? ""} aria-label="Event type">
            <option value="">All events</option>
            {TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </Select>
        </div>
        <div className="w-48">
          <Select name="project" defaultValue={search.project ?? ""} aria-label="Project">
            <option value="">All projects</option>
            {projects.data.map((p) => (
              <option key={p.id} value={p.key}>
                {p.name}
              </option>
            ))}
          </Select>
        </div>
        <div className="w-44">
          <Select name="actor_type" defaultValue={search.actor_type ?? ""} aria-label="Made by">
            <option value="">People and keys</option>
            <option value="user">People</option>
            <option value="api_key">API keys</option>
          </Select>
        </div>
        <button type="submit" className={buttonClass("secondary")}>
          Filter
        </button>
        {search.type || search.project || search.actor_type ? (
          <Link href={`/app/${org}/audit-log`} className="text-sm text-zinc-500 underline">
            Clear
          </Link>
        ) : null}
      </form>
      <Card>
        {events.data.length === 0 ? (
          <Empty title="No events match." />
        ) : (
          <Table head={["When", "Event", "By", "Where", "Changes"]}>
            {events.data.map((e) => (
              <tr key={e.id} className="align-top">
                <td className={`${cell} whitespace-nowrap text-zinc-500`}>{when(e.created_at)}</td>
                <td className={cell}>
                  <Code>{e.type}</Code>
                </td>
                <td className={cell}>
                  <div>{e.actor.name ?? e.actor.id}</div>
                  <Badge tone={e.actor.type === "user" ? "indigo" : "neutral"}>{e.actor.type === "user" ? "person" : "API key"}</Badge>
                </td>
                <td className={`${cell} text-zinc-600`}>{e.project_id ? (projectName.get(e.project_id) ?? e.project_id) : "Organization"}</td>
                <td className={`${cell} max-w-md text-xs text-zinc-600`}>
                  <ul className="space-y-0.5">
                    {changes(e)
                      .slice(0, 6)
                      .map((c, i) => (
                        <li key={i} className="truncate font-mono" title={c}>
                          {c}
                        </li>
                      ))}
                  </ul>
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      {older ? (
        <Link href={older} className={buttonClass("secondary")}>
          Older events
        </Link>
      ) : null}
    </div>
  );
}
