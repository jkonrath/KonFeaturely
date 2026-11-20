import type { Metadata } from "next";
import { getOrThrow } from "@/dashboard/api";
import { requireMember } from "@/dashboard/context";
import type { ApiKey, List } from "@/dashboard/types";
import { createApiKey, revokeApiKey } from "../../actions";
import { ActionForm, SubmitButton } from "../../_ui/client";
import { Badge, Card, CardHeader, Code, Field, Input, Notice, PageHeader, Select, Table, cell, when } from "../../_ui/ui";

export const metadata: Metadata = { title: "API keys · KonFeaturely" };

export default async function ApiKeysPage({ params }: { params: Promise<{ org: string }> }) {
  const { org } = await params;
  const m = await requireMember(org);
  if (!m.can("api_keys.manage")) {
    return (
      <div className="max-w-4xl">
        <PageHeader title="API keys" />
        <Notice>Only admins and owners can see and manage API keys.</Notice>
      </div>
    );
  }
  const keys = await getOrThrow<List<ApiKey>>(m.auth, "/v1/api-keys?limit=100");

  return (
    <div className="max-w-5xl space-y-6">
      <PageHeader
        title="API keys"
        description="Server keys call the whole API with their role. Client keys can only evaluate flags, so they're safe to ship in a browser or app."
      />
      <Card>
        <Table head={["Name", "Type", "Role", "Key", "Created", ""]}>
          {keys.data.map((k) => (
            <tr key={k.id} className={k.revoked_at ? "text-zinc-400" : undefined}>
              <td className={cell}>{k.name ?? <span className="text-zinc-400">Unnamed</span>}</td>
              <td className={cell}>
                <Badge tone={k.type === "server" ? "indigo" : "neutral"}>{k.type}</Badge>
              </td>
              <td className={cell}>{k.role ?? "—"}</td>
              <td className={cell}>
                <Code>{k.prefix}…</Code>
              </td>
              <td className={`${cell} whitespace-nowrap text-zinc-500`}>{when(k.created_at)}</td>
              <td className={`${cell} text-right`}>
                {k.revoked_at ? (
                  <Badge tone="red" title={`Revoked ${when(k.revoked_at)}`}>
                    revoked
                  </Badge>
                ) : (
                  <ActionForm action={revokeApiKey} confirm={`Revoke ${k.name ?? k.prefix}? Anything using it stops working right away.`}>
                    <input type="hidden" name="org" value={org} />
                    <input type="hidden" name="key" value={k.id} />
                    <SubmitButton variant="danger" size="sm">
                      Revoke
                    </SubmitButton>
                  </ActionForm>
                )}
              </td>
            </tr>
          ))}
        </Table>
      </Card>
      <Card>
        <CardHeader title="New API key" description="You'll see the full key once, right after you create it." />
        <ActionForm action={createApiKey} resetOnSuccess className="flex flex-wrap items-end gap-4 p-5">
          <input type="hidden" name="org" value={org} />
          <div className="w-64">
            <Field label="Name" htmlFor="key_name">
              <Input id="key_name" name="name" maxLength={100} placeholder="CI pipeline" />
            </Field>
          </div>
          <div className="w-40">
            <Field label="Type" htmlFor="key_type">
              <Select id="key_type" name="type" defaultValue="server">
                <option value="server">Server</option>
                <option value="client">Client</option>
              </Select>
            </Field>
          </div>
          <div className="w-40">
            <Field label="Role (server keys)" htmlFor="key_role">
              <Select id="key_role" name="role" defaultValue="editor">
                <option value="admin">Admin</option>
                <option value="editor">Editor</option>
                <option value="viewer">Viewer</option>
              </Select>
            </Field>
          </div>
          <SubmitButton>Create key</SubmitButton>
        </ActionForm>
      </Card>
    </div>
  );
}
