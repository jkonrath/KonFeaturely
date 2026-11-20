import type { Metadata } from "next";
import { requireMember } from "@/dashboard/context";
import { createEnvironment, deleteEnvironment, renameEnvironment, setProtection } from "../../../../actions";
import { ActionForm, SubmitButton } from "../../../../_ui/client";
import { Badge, Card, CardHeader, Code, Field, Input, PageHeader } from "../../../../_ui/ui";
import { loadProject } from "../data";

export const metadata: Metadata = { title: "Environments · KonFeaturely" };

export default async function EnvironmentsPage({ params }: { params: Promise<{ org: string; project: string }> }) {
  const { org, project } = await params;
  const m = await requireMember(org);
  const { project: p, environments } = await loadProject(m.auth, project);
  const canManage = m.can("environments.manage");
  const canProtect = m.can("environments.protect");
  const hidden = (env?: string) => (
    <>
      <input type="hidden" name="org" value={org} />
      <input type="hidden" name="project" value={project} />
      {env ? <input type="hidden" name="environment" value={env} /> : null}
    </>
  );

  return (
    <div className="max-w-4xl space-y-6">
      <PageHeader
        title="Environments"
        description={
          <>
            {p.name} · Each environment has its own on/off state, rules, and rollout for every flag.
          </>
        }
      />
      {environments.map((e) => (
        <Card key={e.id} aria-label={e.name}>
          <CardHeader
            title={
              <span className="flex items-center gap-2">
                {e.name} <Code>{e.key}</Code>
                {e.protection.enabled ? <Badge tone="amber">protected</Badge> : null}
              </span>
            }
            description={
              e.protection.enabled
                ? `Only owners${e.protection.allowed_roles.length ? ` and ${e.protection.allowed_roles.join(" and ")}s` : ""} can change flag configs here.`
                : "Anyone with the editor role or higher can change flag configs here."
            }
            actions={
              canManage && environments.length > 1 ? (
                <ActionForm action={deleteEnvironment} confirm={`Delete ${e.name}? Its flag configs are deleted too. This can't be undone.`}>
                  {hidden(e.key)}
                  <SubmitButton variant="danger" size="sm">
                    Delete
                  </SubmitButton>
                </ActionForm>
              ) : null
            }
          />
          <div className="grid gap-6 p-5 md:grid-cols-2">
            <ActionForm action={renameEnvironment} className="flex flex-wrap items-end gap-2 self-start">
              {hidden(e.key)}
              <div className="min-w-0 flex-1">
                <Field label="Name" htmlFor={`name_${e.id}`}>
                  <Input id={`name_${e.id}`} name="name" required maxLength={100} defaultValue={e.name} disabled={!canManage} />
                </Field>
              </div>
              {canManage ? <SubmitButton variant="secondary">Rename</SubmitButton> : null}
            </ActionForm>
            <ActionForm action={setProtection} className="space-y-2">
              {hidden(e.key)}
              <fieldset disabled={!canProtect} className="space-y-2">
                <legend className="mb-1 text-sm font-medium text-zinc-700">Protection</legend>
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" name="protected" defaultChecked={e.protection.enabled} className="size-4 accent-indigo-600" />
                  Protect this environment
                </label>
                <div className="pl-6 text-sm text-zinc-600">
                  <p className="mb-1">Besides owners, who can change its flag configs:</p>
                  {(["admin", "editor"] as const).map((r) => (
                    <label key={r} className="mr-4 inline-flex items-center gap-2">
                      <input type="checkbox" name={`allow_${r}`} defaultChecked={e.protection.allowed_roles.includes(r)} className="size-4 accent-indigo-600" />
                      {r === "admin" ? "Admins" : "Editors"}
                    </label>
                  ))}
                </div>
              </fieldset>
              {canProtect ? (
                <SubmitButton variant="secondary" size="sm">
                  Save protection
                </SubmitButton>
              ) : (
                <p className="text-xs text-zinc-500">Only admins and owners can change protection.</p>
              )}
            </ActionForm>
          </div>
        </Card>
      ))}
      {canManage ? (
        <Card>
          <CardHeader title="New environment" description="Every flag in the project gets a config in the new environment." />
          <ActionForm action={createEnvironment} resetOnSuccess className="grid gap-4 p-5 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
            {hidden()}
            <Field label="Name" htmlFor="env_name">
              <Input id="env_name" name="name" required maxLength={100} placeholder="QA" />
            </Field>
            <Field label="Key" htmlFor="env_key">
              <Input id="env_key" name="key" required pattern="[a-z][a-z0-9\-]{0,63}" placeholder="qa" className="font-mono" />
            </Field>
            <SubmitButton>Create environment</SubmitButton>
          </ActionForm>
        </Card>
      ) : null}
    </div>
  );
}
