import { baseUrl } from "@/auth/config";
import { linkEmail, sendEmail } from "./send";

export type InvitationEmail = { to: string; organizationName: string; role: string; token: string; expiresAt: Date };

/** The link an invited person opens. The token is only ever in this link. */
export const invitationUrl = (token: string) => `${baseUrl()}/invite/${token}`;

export async function sendInvitationEmail(email: InvitationEmail): Promise<void> {
  await sendEmail(
    linkEmail(
      email.to,
      `You're invited to ${email.organizationName} on KonFeaturely`,
      `You've been invited to join ${email.organizationName} on KonFeaturely as ${/^[aeiou]/.test(email.role) ? "an" : "a"} ${email.role}.`,
      "Accept the invitation",
      invitationUrl(email.token),
      `This link works until ${email.expiresAt.toISOString().slice(0, 10)}. Sign in with ${email.to} to accept it. If you weren't expecting this, you can ignore it.`,
    ),
  );
}

export async function sendSignInEmail(to: string, url: string): Promise<void> {
  await sendEmail(
    linkEmail(to, "Your KonFeaturely sign-in link", "Use this link to sign in to KonFeaturely.", "Sign in", url, "The link works once and expires in 15 minutes. If you didn't ask for it, you can ignore this email."),
  );
}
