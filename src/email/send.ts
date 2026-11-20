// Sends email through Resend's HTTP API (https://resend.com/docs/api-reference).
// With no RESEND_API_KEY, the email is logged instead, which is how local
// development works: copy the link from the terminal.

export type Email = { to: string; subject: string; text: string; html: string };

const DEFAULT_FROM = "KonFeaturely <onboarding@resend.dev>";

// Tests read sent emails from here instead of the network.
export const outbox: Email[] = [];

export async function sendEmail(email: Email): Promise<void> {
  if (process.env.VITEST) {
    outbox.push(email);
    return;
  }
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    console.info(`[email] Not sent (RESEND_API_KEY isn't set). To: ${email.to}\nSubject: ${email.subject}\n\n${email.text}`);
    return;
  }
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: process.env.EMAIL_FROM ?? DEFAULT_FROM, to: [email.to], subject: email.subject, text: email.text, html: email.html }),
  });
  if (!res.ok) throw new Error(`Resend rejected the email to ${email.to}: ${res.status} ${await res.text()}`);
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

/** A plain email with one paragraph and one button-style link. */
export function linkEmail(to: string, subject: string, intro: string, linkText: string, url: string, outro: string): Email {
  return {
    to,
    subject,
    text: `${intro}\n\n${linkText}: ${url}\n\n${outro}`,
    html: `<p>${escapeHtml(intro)}</p><p><a href="${escapeHtml(url)}">${escapeHtml(linkText)}</a></p><p style="color:#666">${escapeHtml(outro)}</p>`,
  };
}
