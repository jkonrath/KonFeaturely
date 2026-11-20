import type { Metadata } from "next";
import Link from "next/link";
import { apiPath, getOrThrow } from "@/dashboard/api";
import { requireMember } from "@/dashboard/context";
import type { List, Project, Webhook } from "@/dashboard/types";
import { createWebhook } from "../../../../actions";
import { ActionForm, SubmitButton } from "../../../../_ui/client";
import { Badge, Card, CardHeader, Empty, Field, Input, Notice, PageHeader, Table, cell } from "../../../../_ui/ui";
import { EventsField } from "./events-field";

export const metadata: Metadata = { title: "Webhooks · KonFeaturely" };

export default async function WebhooksPage({ params }: { params: Promise<{ org: string; project: string }> }) {
  const { org, project } = await params;
  const m = await requireMember(org);
  if (!m.can("webhooks.manage")) {
    return (
      <div className="max-w-4xl">
        <PageHeader title="Webhooks" />
        <Notice>Only admins and owners can see and manage webhooks.</Notice>
      </div>
    );
  }
  const [p, hooks] = await Promise.all([
    getOrThrow<Project>(m.auth, apiPath(["projects", project])),
    getOrThrow<List<Webhook>>(m.auth, apiPath(["projects", project, "webhooks"], { limit: 100 })),
  ]);
  const base = `/app/${org}/projects/${project}/webhooks`;

  return (
    <div className="max-w-5xl space-y-6">
      <PageHeader title="Webhooks" description={`${p.name} · We POST a signed event to each endpoint when its flags change.`} />
      <Card>
        {hooks.data.length === 0 ? (
          <Empty title="No webhook endpoints yet." />
        ) : (
          <Table head={["Endpoint", "Events", "Status"]}>
            {hooks.data.map((h) => (
              <tr key={h.id}>
                <td className={cell}>
                  <Link href={`${base}/${h.id}`} className="font-mono text-sm text-indigo-700 hover:underline">
                    {h.url}
                  </Link>
                  {h.description ? <div className="text-xs text-zinc-500">{h.description}</div> : null}
                </td>
                <td className={`${cell} text-xs text-zinc-600`}>{h.events.join(", ")}</td>
                <td className={cell}>{h.enabled ? <Badge tone="green">enabled</Badge> : <Badge>disabled</Badge>}</td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      <Card>
        <CardHeader title="New endpoint" description="The URL must be public HTTPS." />
        <ActionForm action={createWebhook} className="grid gap-4 p-5">
          <input type="hidden" name="org" value={org} />
          <input type="hidden" name="project" value={project} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="URL" htmlFor="hook_url">
              <Input id="hook_url" name="url" type="url" required placeholder="https://example.com/webhooks/konfeaturely" />
            </Field>
            <Field label="Description (optional)" htmlFor="hook_description">
              <Input id="hook_description" name="description" maxLength={200} placeholder="Slack notifier" />
            </Field>
          </div>
          <EventsField selected={["flag.created", "flag.updated", "flag.archived", "flag.config.updated"]} />
          <div className="flex justify-end">
            <SubmitButton>Create endpoint</SubmitButton>
          </div>
        </ActionForm>
      </Card>
    </div>
  );
}
