import type { Metadata } from "next";
import Link from "next/link";
import { apiPath, getOrThrow } from "@/dashboard/api";
import { requireMember } from "@/dashboard/context";
import type { Project, Segment } from "@/dashboard/types";
import { createSegment } from "../../../../actions";
import { ActionForm, SubmitButton } from "../../../../_ui/client";
import { Card, CardHeader, Code, Empty, Field, Input, PageHeader, Table, cell } from "../../../../_ui/ui";
import { loadSegments } from "../data";

export const metadata: Metadata = { title: "Segments · KonFeaturely" };

/** "2 keys, plan is one of beta" and so on, for the list. */
function summary(s: Segment) {
  const parts: string[] = [];
  if (s.included.length) parts.push(`${s.included.length} included ${s.included.length === 1 ? "key" : "keys"}`);
  if (s.conditions.length) {
    const n = s.conditions.length;
    parts.push(n === 1 ? "1 condition" : `${n} conditions, ${s.match === "all" ? "all" : "any"} must match`);
  }
  if (s.excluded.length) parts.push(`${s.excluded.length} excluded`);
  return parts.join(" · ") || "Empty";
}

export default async function SegmentsPage({ params }: { params: Promise<{ org: string; project: string }> }) {
  const { org, project } = await params;
  const m = await requireMember(org);
  const [p, segments] = await Promise.all([getOrThrow<Project>(m.auth, apiPath(["projects", project])), loadSegments(m.auth, project)]);
  const base = `/app/${org}/projects/${project}/segments`;

  return (
    <div className="max-w-5xl space-y-6">
      <PageHeader
        title="Segments"
        description={`${p.name} · Groups of contexts, such as beta testers, that any flag's rules can target. A segment is the same in every environment.`}
      />
      <Card>
        {segments.length === 0 ? (
          <Empty title="No segments yet.">Create one below, then target it from a flag rule with “is in segment”.</Empty>
        ) : (
          <Table head={["Segment", "Who's in it", "Updated"]}>
            {segments.map((s) => (
              <tr key={s.id}>
                <td className={cell}>
                  <Link href={`${base}/${s.key}`} className="font-medium text-indigo-700 hover:underline">
                    {s.name}
                  </Link>
                  <div className="mt-0.5">
                    <Code>{s.key}</Code>
                  </div>
                </td>
                <td className={`${cell} text-zinc-600`}>
                  {summary(s)}
                  {s.description ? <div className="text-xs text-zinc-500">{s.description}</div> : null}
                </td>
                <td className={`${cell} whitespace-nowrap text-zinc-500`}>{s.updated_at.slice(0, 10)}</td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      {m.can("segments.write") ? (
        <Card>
          <CardHeader title="New segment" description="Name it here, then add keys and conditions on the next page." />
          <ActionForm action={createSegment} className="grid gap-4 p-5">
            <input type="hidden" name="org" value={org} />
            <input type="hidden" name="project" value={project} />
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Name" htmlFor="segment_name">
                <Input id="segment_name" name="name" required maxLength={100} placeholder="Beta testers" />
              </Field>
              <Field label="Key" htmlFor="segment_key" hint="Lowercase letters, digits, and hyphens. Flag rules use it, and it can't change.">
                <Input id="segment_key" name="key" required pattern="[a-z][a-z0-9\-]{0,63}" className="font-mono" placeholder="beta-testers" />
              </Field>
              <Field label="Description (optional)" htmlFor="segment_description">
                <Input id="segment_description" name="description" maxLength={500} placeholder="People who opted in to early features" />
              </Field>
            </div>
            <div className="flex justify-end">
              <SubmitButton>Create segment</SubmitButton>
            </div>
          </ActionForm>
        </Card>
      ) : null}
    </div>
  );
}
