import type { Metadata } from "next";
import { getOrThrow } from "@/dashboard/api";
import { requireMember } from "@/dashboard/context";
import type { Invitation, List, Member, Role } from "@/dashboard/types";
import { changeRole, inviteMember, removeMember, revokeInvitation } from "../../actions";
import { ActionForm, SubmitButton } from "../../_ui/client";
import { Badge, Card, CardHeader, Empty, Field, Input, PageHeader, Select, Table, cell, when } from "../../_ui/ui";

export const metadata: Metadata = { title: "Members · KonFeaturely" };

const ROLE_HELP: Record<Role, string> = {
  owner: "Everything, including managing owners",
  admin: "Manage projects, environments, keys, webhooks, and members",
  editor: "Create and change flags and their configs",
  viewer: "Read only",
};

export default async function MembersPage({ params }: { params: Promise<{ org: string }> }) {
  const { org } = await params;
  const m = await requireMember(org);
  const canManage = m.can("members.manage");
  const isOwner = m.can("owners.manage");
  const [members, invitations] = await Promise.all([
    getOrThrow<List<Member>>(m.auth, "/v1/members?limit=100"),
    m.can("invitations.manage") ? getOrThrow<List<Invitation>>(m.auth, "/v1/invitations?limit=100") : null,
  ]);
  const roles: Role[] = isOwner ? ["owner", "admin", "editor", "viewer"] : ["admin", "editor", "viewer"];
  const pending = invitations?.data.filter((i) => i.status === "pending") ?? [];

  return (
    <div className="max-w-5xl space-y-6">
      <PageHeader title="Members" description="People who can sign in to this organization's dashboard." />
      <Card>
        <Table head={["Person", "Role", "Joined", ""]}>
          {members.data.map((row) => {
            const you = row.id === m.member.id;
            const editable = canManage && (row.role !== "owner" || isOwner);
            return (
              <tr key={row.id}>
                <td className={cell}>
                  <div className="font-medium">
                    {row.user.name || row.user.email} {you ? <Badge tone="indigo">you</Badge> : null}
                  </div>
                  {row.user.name ? <div className="text-xs text-zinc-500">{row.user.email}</div> : null}
                </td>
                <td className={cell}>
                  {editable ? (
                    <ActionForm action={changeRole} className="flex items-center gap-2">
                      <input type="hidden" name="org" value={org} />
                      <input type="hidden" name="member" value={row.id} />
                      <Select name="role" defaultValue={row.role} aria-label={`Role for ${row.user.email}`} className="w-32">
                        {roles.map((r) => (
                          <option key={r} value={r}>
                            {r}
                          </option>
                        ))}
                      </Select>
                      <SubmitButton variant="secondary" size="sm">
                        Save
                      </SubmitButton>
                    </ActionForm>
                  ) : (
                    <span title={ROLE_HELP[row.role]}>{row.role}</span>
                  )}
                </td>
                <td className={`${cell} whitespace-nowrap text-zinc-500`}>{when(row.created_at)}</td>
                <td className={`${cell} text-right`}>
                  {editable ? (
                    <ActionForm
                      action={removeMember}
                      confirm={you ? "Leave this organization? You'll lose access to it." : `Remove ${row.user.email} from the organization?`}
                    >
                      <input type="hidden" name="org" value={org} />
                      <input type="hidden" name="member" value={row.id} />
                      <SubmitButton variant="danger" size="sm">
                        {you ? "Leave" : "Remove"}
                      </SubmitButton>
                    </ActionForm>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </Table>
      </Card>
      <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
        {(Object.keys(ROLE_HELP) as Role[]).map((r) => (
          <div key={r} className="contents">
            <dt className="font-medium">{r}</dt>
            <dd className="text-zinc-500">{ROLE_HELP[r]}</dd>
          </div>
        ))}
      </dl>
      {invitations ? (
        <Card>
          <CardHeader title="Invitations" description="Invitations last 7 days. To add an owner, invite them with another role, then make them an owner here." />
          {pending.length ? (
            <Table head={["Email", "Role", "Invited by", "Expires", ""]}>
              {pending.map((i) => (
                <tr key={i.id}>
                  <td className={cell}>{i.email}</td>
                  <td className={cell}>{i.role}</td>
                  <td className={`${cell} text-zinc-500`}>{i.invited_by.name ?? i.invited_by.id}</td>
                  <td className={`${cell} whitespace-nowrap text-zinc-500`}>{when(i.expires_at)}</td>
                  <td className={`${cell} text-right`}>
                    <ActionForm action={revokeInvitation}>
                      <input type="hidden" name="org" value={org} />
                      <input type="hidden" name="invitation" value={i.id} />
                      <SubmitButton variant="danger" size="sm">
                        Revoke
                      </SubmitButton>
                    </ActionForm>
                  </td>
                </tr>
              ))}
            </Table>
          ) : (
            <Empty title="No pending invitations." />
          )}
          <ActionForm action={inviteMember} resetOnSuccess className="flex flex-wrap items-end gap-4 border-t border-zinc-200 p-5">
            <input type="hidden" name="org" value={org} />
            <div className="w-72">
              <Field label="Email" htmlFor="invite_email">
                <Input id="invite_email" name="email" type="email" required placeholder="sam@example.com" />
              </Field>
            </div>
            <div className="w-40">
              <Field label="Role" htmlFor="invite_role">
                <Select id="invite_role" name="role" defaultValue="editor">
                  <option value="admin">admin</option>
                  <option value="editor">editor</option>
                  <option value="viewer">viewer</option>
                </Select>
              </Field>
            </div>
            <SubmitButton>Send invitation</SubmitButton>
          </ActionForm>
        </Card>
      ) : null}
    </div>
  );
}
