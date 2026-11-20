import type { Metadata } from "next";
import Link from "next/link";
import { getOrThrow } from "@/dashboard/api";
import { requireMember } from "@/dashboard/context";
import type { List, Project } from "@/dashboard/types";
import { createProject } from "../../actions";
import { ActionForm, SubmitButton } from "../../_ui/client";
import { Card, CardHeader, Code, Field, Input, PageHeader, Table, cell } from "../../_ui/ui";

export const metadata: Metadata = { title: "Projects · KonFeaturely" };

export default async function ProjectsPage({ params }: { params: Promise<{ org: string }> }) {
  const { org } = await params;
  const m = await requireMember(org);
  const projects = await getOrThrow<List<Project>>(m.auth, "/v1/projects?limit=100");

  return (
    <div className="max-w-4xl space-y-6">
      <PageHeader title="Projects" description="Each project has its own flags and environments." />
      <Card>
        <Table head={["Name", "Key", "Created"]}>
          {projects.data.map((p) => (
            <tr key={p.id}>
              <td className={cell}>
                <Link href={`/app/${org}/projects/${p.key}/flags`} className="font-medium text-indigo-700 hover:underline">
                  {p.name}
                </Link>
              </td>
              <td className={cell}>
                <Code>{p.key}</Code>
              </td>
              <td className={`${cell} text-zinc-500`}>{p.created_at.slice(0, 10)}</td>
            </tr>
          ))}
        </Table>
      </Card>
      {m.can("projects.manage") ? (
        <Card>
          <CardHeader title="New project" description="New projects start with development, staging, and production environments." />
          <ActionForm action={createProject} className="grid gap-4 p-5 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
            <input type="hidden" name="org" value={org} />
            <Field label="Name" htmlFor="project_name">
              <Input id="project_name" name="name" required maxLength={100} placeholder="Checkout" />
            </Field>
            <Field label="Key" htmlFor="project_key">
              <Input id="project_key" name="key" required pattern="[a-z][a-z0-9\-]{0,63}" placeholder="checkout" className="font-mono" />
            </Field>
            <SubmitButton>Create project</SubmitButton>
          </ActionForm>
        </Card>
      ) : null}
    </div>
  );
}
