import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { apiPath, callApi } from "@/dashboard/api";
import { requireMember } from "@/dashboard/context";
import type { Segment } from "@/dashboard/types";
import { deleteSegment } from "../../../../../actions";
import { ActionForm, SubmitButton } from "../../../../../_ui/client";
import { Card, CardHeader, Code, Empty, Notice, Table, cell } from "../../../../../_ui/ui";
import { loadProject, lockReason, segmentUsage } from "../../data";
import { SegmentEditor } from "./segment-editor";

type Props = { params: Promise<{ org: string; project: string; segment: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return { title: `${(await params).segment} · KonFeaturely` };
}

export default async function SegmentPage({ params }: Props) {
  const { org, project, segment: segmentKey } = await params;
  const m = await requireMember(org);
  const result = await callApi<Segment>(m.auth, "GET", apiPath(["projects", project, "segments", segmentKey]));
  if (!result.ok) notFound();
  const segment = result.data;
  const { environments } = await loadProject(m.auth, project);
  const uses = await segmentUsage(m.auth, project, segment.key, environments);

  // A change applies wherever the segment is used, so it needs the right to
  // change each of those environments (the API checks this too).
  const canWrite = m.can("segments.write");
  const blocked = [...new Map(uses.map((u) => [u.environment.id, u.environment])).values()].map((e) => lockReason(m.member.role, e)).find(Boolean);
  const lock = !canWrite ? "Your role can't change segments." : blocked ? `${blocked} A flag rule there uses this segment.` : null;

  return (
    <div className="max-w-5xl space-y-6">
      <div>
        <Link href={`/app/${org}/projects/${project}/segments`} className="text-sm text-zinc-500 hover:text-zinc-800">
          ← Segments
        </Link>
        <div className="mt-2 flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">{segment.name}</h1>
            <div className="mt-1 text-sm text-zinc-500">
              <Code>{segment.key}</Code>
            </div>
          </div>
          {canWrite ? (
            <ActionForm action={deleteSegment} confirm={`Delete ${segment.name}? This can't be undone.`}>
              <input type="hidden" name="org" value={org} />
              <input type="hidden" name="project" value={project} />
              <input type="hidden" name="segment" value={segment.key} />
              <SubmitButton variant="danger">Delete</SubmitButton>
            </ActionForm>
          ) : null}
        </div>
      </div>

      {lock ? <Notice tone="amber">{lock} You can look, but not change anything here.</Notice> : null}

      <SegmentEditor org={org} project={project} segment={segment} readOnly={!!lock} />

      <Card>
        <CardHeader title="Used by" description="Flag rules that target this segment. A segment can't be deleted while a rule uses it." />
        {uses.length === 0 ? (
          <Empty title="No flag rules use this segment yet." />
        ) : (
          <Table head={["Flag", "Environment"]}>
            {uses.map((u) => (
              <tr key={`${u.flag.id}-${u.environment.id}`}>
                <td className={cell}>
                  <Link href={`/app/${org}/projects/${project}/flags/${u.flag.key}?env=${u.environment.key}`} className="font-medium text-indigo-700 hover:underline">
                    {u.flag.name}
                  </Link>
                </td>
                <td className={`${cell} text-zinc-600`}>{u.environment.name}</td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </div>
  );
}
