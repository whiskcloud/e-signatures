// The app's emails: short, plain, one button. Each answers subject, HTML and text.
import { html, raw } from "hono/html";
import { formatDate, isColor } from "./model.js";
import type { Settings } from "./store.js";

export type Mail = Readonly<{ to: string; subject: string; html: string; text: string }>;

type Body = Readonly<{ to: string; subject: string; lines: readonly string[]; quote?: string; button?: Readonly<{ href: string; label: string }>; after?: readonly string[] }>;

const compose = async (s: Settings, b: Body): Promise<Mail> => {
  const accent = isColor(s.accent) ? s.accent : "#e85d2a";
  const page = await html`<!doctype html><html><body style="margin:0;background:#f6f4ef;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#1d1b16">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#fff;border-radius:14px;border:1px solid #e7e2d6">
<tr><td style="padding:28px 28px 8px;font-weight:700;font-size:15px"><span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${raw(accent)};margin-right:8px"></span>${s.business_name}</td></tr>
<tr><td style="padding:8px 28px 28px;font-size:16px;line-height:1.55">
${b.lines.map((l, i) => (i === 0 ? html`<p style="margin:0 0 14px;font-size:20px;font-weight:700;line-height:1.3">${l}</p>` : html`<p style="margin:0 0 14px">${l}</p>`))}
${b.quote ? html`<p style="margin:0 0 14px;padding:12px 16px;background:#f6f4ef;border-radius:8px;white-space:pre-wrap">${b.quote}</p>` : ""}
${b.button ? html`<p style="margin:22px 0"><a href="${b.button.href}" style="display:inline-block;background:${raw(accent)};color:#fff;text-decoration:none;font-weight:650;padding:13px 22px;border-radius:10px">${b.button.label}</a></p>` : ""}
${(b.after ?? []).map((l) => html`<p style="margin:0 0 10px;color:#6b665b;font-size:13px">${l}</p>`)}
</td></tr></table></td></tr></table></body></html>`;
  const text = [...b.lines.flatMap((l) => [l, ""]), ...(b.quote ? [b.quote, ""] : []), ...(b.button ? [`${b.button.label}: ${b.button.href}`, ""] : []), ...(b.after ?? [])].join("\n").trim() + "\n";
  return { to: b.to, subject: b.subject, html: page.toString(), text };
};

const sender = (owner: string, s: Settings) => owner || s.business_name;
const privateLink = "This link is yours alone. Don't forward this email.";

export type Facts = Readonly<{ title: string; owner: string; message: string; subject: string; expiresAt: Date | null }>;

export const requestEmail = (s: Settings, d: Facts, to: string, link: string) =>
  compose(s, {
    to,
    subject: d.subject || `${sender(d.owner, s)} sent you "${d.title}" to sign`,
    lines: [`Please sign "${d.title}"`, `${sender(d.owner, s)} has sent you an agreement to read and sign. It takes a minute, on your phone or computer, with no account.`],
    quote: d.message || undefined,
    button: { href: link, label: "Review and sign" },
    after: [...(d.expiresAt ? [`Please sign by ${formatDate(d.expiresAt, s.time_zone)}.`] : []), privateLink],
  });

export const reminderEmail = (s: Settings, d: Facts, to: string, link: string) =>
  compose(s, {
    to,
    subject: `Reminder: "${d.title}" is waiting for your signature`,
    lines: [`"${d.title}" is waiting for you`, `${sender(d.owner, s)} is still waiting for your signature.`],
    button: { href: link, label: "Review and sign" },
    after: [...(d.expiresAt ? [`Please sign by ${formatDate(d.expiresAt, s.time_zone)}.`] : []), privateLink],
  });

export const signedEmail = (s: Settings, title: string, to: string, who: string, left: number, link: string) =>
  compose(s, {
    to,
    subject: `${who} signed "${title}"`,
    lines: [`${who} signed "${title}"`, left === 1 ? "One more signature to go." : `${left} more signatures to go.`],
    button: { href: link, label: "See the contract" },
  });

export const completedEmail = (s: Settings, title: string, to: string, link: string, forOwner: boolean) =>
  compose(s, {
    to,
    subject: `"${title}" is signed`,
    lines: [`"${title}" is signed by everyone`, forOwner ? "The signed PDF, with its certificate of completion, is ready." : "Here is your copy of the signed PDF, with its certificate of completion."],
    button: { href: link, label: "Download the signed PDF" },
    after: forOwner ? [] : ["Keep this email: the button gets you your copy again later."],
  });

export const declinedEmail = (s: Settings, title: string, to: string, who: string, reason: string, link: string) =>
  compose(s, {
    to,
    subject: `${who} declined "${title}"`,
    lines: [`${who} declined to sign "${title}"`, reason ? "They said:" : "They didn't give a reason."],
    quote: reason || undefined,
    button: { href: link, label: "See the contract" },
  });

export const withdrawnEmail = (s: Settings, title: string, to: string, owner: string, reason: string) =>
  compose(s, {
    to,
    subject: `"${title}" was withdrawn`,
    lines: [`"${title}" was withdrawn`, `${sender(owner, s)} withdrew this signing request, so there is nothing more for you to do.`],
    quote: reason || undefined,
  });

export const expiredEmail = (s: Settings, title: string, to: string, link: string) =>
  compose(s, {
    to,
    subject: `"${title}" expired before everyone signed`,
    lines: [`"${title}" expired`, "Not everyone signed before the deadline. Send it again from its template."],
    button: { href: link, label: "See the contract" },
  });
