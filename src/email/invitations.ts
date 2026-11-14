// Sends invitation emails. Email delivery (Resend) arrives with Phase 2's auth
// step, together with the page that accepts an invitation. Until then this only
// logs, and no organization can invite anyone anyway: invitations need a
// claimed organization, and claiming needs sign-up.

export type InvitationEmail = { to: string; organizationName: string; role: string; token: string; expiresAt: Date };

export async function sendInvitationEmail(email: InvitationEmail): Promise<void> {
  console.info(`[email] Invitation for ${email.to} to join ${email.organizationName} as ${email.role} (not sent: email isn't set up yet).`);
}
