import type { Metadata } from "next";
import { getOrThrow } from "@/dashboard/api";
import { requireMember } from "@/dashboard/context";
import type { Organization } from "@/dashboard/types";
import { updateOrganization } from "../../actions";
import { ActionForm, SubmitButton } from "../../_ui/client";
import { Card, CardHeader, Code, Field, Input, PageHeader, when } from "../../_ui/ui";

export const metadata: Metadata = { title: "Settings · KonFeaturely" };

export default async function SettingsPage({ params }: { params: Promise<{ org: string }> }) {
  const { org } = await params;
  const m = await requireMember(org);
  const o = await getOrThrow<Organization>(m.auth, "/v1/organization");
  const canEdit = m.can("organization.update");

  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader title="Settings" />
      <Card>
        <CardHeader title="Organization" description={canEdit ? undefined : "Only admins and owners can change these."} />
        <ActionForm action={updateOrganization} className="grid gap-4 p-5">
          <input type="hidden" name="org" value={org} />
          <Field label="Name" htmlFor="org_name">
            <Input id="org_name" name="name" required maxLength={100} defaultValue={o.name} disabled={!canEdit} />
          </Field>
          <Field label="Slug" htmlFor="org_slug" hint="A short, unique name: lowercase letters, digits, and hyphens.">
            <Input id="org_slug" name="slug" required pattern="[a-z][a-z0-9\-]{1,38}[a-z0-9]" defaultValue={o.slug} disabled={!canEdit} className="font-mono" />
          </Field>
          {canEdit ? (
            <div className="flex justify-end">
              <SubmitButton>Save</SubmitButton>
            </div>
          ) : null}
        </ActionForm>
      </Card>
      <Card>
        <CardHeader title="Details" />
        <dl className="grid gap-x-6 gap-y-2 p-5 text-sm sm:grid-cols-[10rem_1fr]">
          <dt className="text-zinc-500">Organization ID</dt>
          <dd>
            <Code>{o.id}</Code>
          </dd>
          <dt className="text-zinc-500">Created</dt>
          <dd>{when(o.created_at)}</dd>
          {o.claimed_at && o.id.startsWith("sbx_") ? (
            <>
              <dt className="text-zinc-500">Claimed from a sandbox</dt>
              <dd>{when(o.claimed_at)}</dd>
            </>
          ) : null}
          <dt className="text-zinc-500">Your role</dt>
          <dd>{m.member.role}</dd>
        </dl>
      </Card>
    </div>
  );
}
