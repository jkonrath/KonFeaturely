import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { apiPath, callApi } from "@/dashboard/api";
import { requireMember } from "@/dashboard/context";
import type { Flag } from "@/dashboard/types";
import { setArchived, updateFlag } from "../../../../../actions";
import { ActionForm, SubmitButton } from "../../../../../_ui/client";
import { Badge, Card, CardHeader, Code, Field, Input, Notice, Textarea, cx, valueText } from "../../../../../_ui/ui";
import { loadConfigs, loadProject, loadSegments, lockReason } from "../../data";
import { ConfigEditor } from "./config-editor";

type Props = { params: Promise<{ org: string; project: string; flag: string }>; searchParams: Promise<{ env?: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return { title: `${(await params).flag} · KonFeaturely` };
}

export default async function FlagPage({ params, searchParams }: Props) {
  const { org, project, flag: flagKey } = await params;
  const { env } = await searchParams;
  const m = await requireMember(org);
  const flagResult = await callApi<Flag>(m.auth, "GET", apiPath(["projects", project, "flags", flagKey]));
  if (!flagResult.ok) notFound();
  const flag = flagResult.data;
  const { environments } = await loadProject(m.auth, project);
  const [configs, segments] = await Promise.all([loadConfigs(m.auth, project, flag.key, environments), loadSegments(m.auth, project)]);
  const current = environments.find((e) => e.key === env) ?? environments[0];
  const config = configs.get(current.id)!;
  const base = `/app/${org}/projects/${project}/flags`;
  const canWrite = m.can("flags.write");
  const hidden = (
    <>
      <input type="hidden" name="org" value={org} />
      <input type="hidden" name="project" value={project} />
      <input type="hidden" name="flag" value={flag.key} />
    </>
  );

  return (
    <div className="max-w-5xl space-y-6">
      <div>
        <Link href={base} className="text-sm text-zinc-500 hover:text-zinc-800">
          ← Flags
        </Link>
        <div className="mt-2 flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">{flag.name}</h1>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-zinc-500">
              <Code>{flag.key}</Code>
              <Badge tone="indigo">{flag.type}</Badge>
              {flag.archived ? <Badge tone="amber">archived</Badge> : null}
              {flag.tags.map((t) => (
                <Badge key={t}>{t}</Badge>
              ))}
            </div>
            {flag.description ? <p className="mt-2 max-w-2xl text-sm text-zinc-600">{flag.description}</p> : null}
          </div>
          {canWrite ? (
            <ActionForm action={setArchived} confirm={flag.archived ? undefined : `Archive ${flag.name}? Evaluations will return FLAG_NOT_FOUND until you unarchive it.`}>
              {hidden}
              <input type="hidden" name="archived" value={String(!flag.archived)} />
              <SubmitButton variant={flag.archived ? "secondary" : "danger"}>{flag.archived ? "Unarchive" : "Archive"}</SubmitButton>
            </ActionForm>
          ) : null}
        </div>
      </div>

      {flag.archived ? <Notice tone="amber">This flag is archived. Evaluations return FLAG_NOT_FOUND, and its configs can&apos;t change until it&apos;s unarchived.</Notice> : null}

      <nav aria-label="Environments" className="flex gap-1 overflow-x-auto border-b border-zinc-200">
        {environments.map((e) => {
          const on = configs.get(e.id)?.enabled;
          return (
            <Link
              key={e.id}
              href={`${base}/${flag.key}?env=${e.key}`}
              aria-current={e.id === current.id ? "page" : undefined}
              className={cx(
                "-mb-px flex items-center gap-2 border-b-2 px-3 py-2 text-sm whitespace-nowrap",
                e.id === current.id ? "border-indigo-600 font-medium text-indigo-700" : "border-transparent text-zinc-600 hover:text-zinc-900",
              )}
            >
              <span className={cx("size-2 rounded-full", on ? "bg-emerald-500" : "bg-zinc-300")} aria-label={on ? "on" : "off"} />
              {e.name}
              {e.protection.enabled ? <span title="Protected environment" aria-label="protected">🔒</span> : null}
            </Link>
          );
        })}
      </nav>

      <ConfigEditor
        key={current.id}
        org={org}
        project={project}
        flag={flag.key}
        environment={{ key: current.key, name: current.name }}
        variations={flag.variations}
        config={config}
        segments={segments.map((sg) => ({ key: sg.key, name: sg.name }))}
        lock={flag.archived ? "This flag is archived." : lockReason(m.member.role, current)}
      />

      <Card>
        <CardHeader title="Flag details" description="Shared by every environment." />
        <ActionForm action={updateFlag} className="grid gap-4 p-5">
          {hidden}
          <input type="hidden" name="type" value={flag.type} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Name" htmlFor="name">
              <Input id="name" name="name" required maxLength={100} defaultValue={flag.name} disabled={!canWrite} />
            </Field>
            <Field label="Tags" htmlFor="tags" hint="Separate tags with commas.">
              <Input id="tags" name="tags" defaultValue={flag.tags.join(", ")} disabled={!canWrite} />
            </Field>
          </div>
          <Field label="Description" htmlFor="description">
            <Input id="description" name="description" maxLength={1000} defaultValue={flag.description ?? ""} disabled={!canWrite} />
          </Field>
          <Field
            label="Variations"
            htmlFor="variations"
            hint={flag.type === "json" ? "One per line, as key = JSON value." : "One per line, as key = value. Configs refer to variations by key."}
          >
            <Textarea
              id="variations"
              name="variations"
              rows={Math.max(2, flag.variations.length)}
              defaultValue={flag.variations.map((v) => `${v.key} = ${valueText(v.value)}`).join("\n")}
              disabled={!canWrite}
            />
          </Field>
          {canWrite ? (
            <div className="flex justify-end">
              <SubmitButton>Save details</SubmitButton>
            </div>
          ) : null}
        </ActionForm>
      </Card>
    </div>
  );
}
