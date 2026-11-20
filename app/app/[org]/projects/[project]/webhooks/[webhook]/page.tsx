import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { apiPath, callApi, getOrThrow } from "@/dashboard/api";
import { requireMember } from "@/dashboard/context";
import type { List, Webhook, WebhookDelivery } from "@/dashboard/types";
import { deleteWebhook, retryDelivery, testWebhook, updateWebhook } from "../../../../../actions";
import { ActionForm, Reveal, SubmitButton } from "../../../../../_ui/client";
import { Badge, Card, CardHeader, Code, Empty, Field, Input, Notice, Table, cell, when } from "../../../../../_ui/ui";
import { EventsField } from "../events-field";

export const metadata: Metadata = { title: "Webhook · KonFeaturely" };

const STATUS_TONE = { pending: "amber", succeeded: "green", failed: "red" } as const;

export default async function WebhookPage({ params }: { params: Promise<{ org: string; project: string; webhook: string }> }) {
  const { org, project, webhook } = await params;
  const m = await requireMember(org);
  if (!m.can("webhooks.manage")) return <Notice>Only admins and owners can see and manage webhooks.</Notice>;
  const path = ["projects", project, "webhooks", webhook];
  const hook = await callApi<Webhook>(m.auth, "GET", apiPath(path));
  if (!hook.ok) notFound();
  const h = hook.data;
  const deliveries = await getOrThrow<List<WebhookDelivery>>(m.auth, apiPath([...path, "deliveries"], { limit: 25 }));
  const hidden = (
    <>
      <input type="hidden" name="org" value={org} />
      <input type="hidden" name="project" value={project} />
      <input type="hidden" name="webhook" value={h.id} />
    </>
  );

  return (
    <div className="max-w-5xl space-y-6">
      <div>
        <Link href={`/app/${org}/projects/${project}/webhooks`} className="text-sm text-zinc-500 hover:text-zinc-800">
          ← Webhooks
        </Link>
        <div className="mt-2 flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="truncate font-mono text-xl font-semibold">{h.url}</h1>
            <div className="mt-1 flex items-center gap-2 text-sm text-zinc-500">
              <Code>{h.id}</Code>
              {h.enabled ? <Badge tone="green">enabled</Badge> : <Badge>disabled</Badge>}
            </div>
          </div>
          <div className="flex gap-2">
            <ActionForm action={testWebhook}>
              {hidden}
              <SubmitButton variant="secondary">Send test event</SubmitButton>
            </ActionForm>
            <ActionForm action={deleteWebhook} confirm="Delete this endpoint? Its delivery history is deleted too.">
              {hidden}
              <SubmitButton variant="danger">Delete</SubmitButton>
            </ActionForm>
          </div>
        </div>
      </div>

      <Card>
        <CardHeader title="Signing secret" description="Each delivery has an X-KonFeaturely-Signature header made with this secret. Check it before trusting a delivery." />
        <div className="p-5">
          <Reveal value={h.secret} />
        </div>
      </Card>

      <Card>
        <CardHeader title="Recent deliveries" description="Failed deliveries are retried up to 5 times. Retry one by hand once it has failed." />
        {deliveries.data.length === 0 ? (
          <Empty title="No deliveries yet.">Change a flag, or send a test event.</Empty>
        ) : (
          <Table head={["Event", "Status", "Attempts", "Response", "Created", ""]}>
            {deliveries.data.map((d) => (
              <tr key={d.id}>
                <td className={cell}>
                  <Code>{d.event_type}</Code>
                </td>
                <td className={cell}>
                  <Badge tone={STATUS_TONE[d.status]}>{d.status}</Badge>
                </td>
                <td className={cell}>{d.attempts}</td>
                <td className={`${cell} text-zinc-600`}>{d.response_code ?? "—"}</td>
                <td className={`${cell} whitespace-nowrap text-zinc-500`}>{when(d.created_at)}</td>
                <td className={`${cell} text-right`}>
                  {d.status === "failed" ? (
                    <ActionForm action={retryDelivery}>
                      {hidden}
                      <input type="hidden" name="delivery" value={d.id} />
                      <SubmitButton variant="secondary" size="sm">
                        Retry
                      </SubmitButton>
                    </ActionForm>
                  ) : null}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <Card>
        <CardHeader title="Settings" />
        <ActionForm action={updateWebhook} className="grid gap-4 p-5">
          {hidden}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="URL" htmlFor="hook_url">
              <Input id="hook_url" name="url" type="url" required defaultValue={h.url} />
            </Field>
            <Field label="Description" htmlFor="hook_description">
              <Input id="hook_description" name="description" maxLength={200} defaultValue={h.description ?? ""} />
            </Field>
          </div>
          <EventsField selected={h.events} />
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="enabled" defaultChecked={h.enabled} className="size-4 accent-indigo-600" />
            Enabled. Disabled endpoints get no deliveries, except test events.
          </label>
          <div className="flex justify-end">
            <SubmitButton>Save</SubmitButton>
          </div>
        </ActionForm>
      </Card>
    </div>
  );
}
