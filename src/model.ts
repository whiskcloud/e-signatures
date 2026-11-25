// Every decision the app makes, as pure functions over plain, read-only data: what a new
// contract needs before it can go out, who signs next, whether a link still opens, when a
// reminder is due, the audit trail's hashes and the webhook signature. No database, no clock,
// no requests: the caller passes `now` in. test/model.test.ts covers each one.
import { createHash, createHmac } from "node:crypto";
import { missingPlaceholders, parseContract, signersNeeded, type Fill } from "./contract.js";

// ----- Shapes -----

export type ContractStatus = "draft" | "sent" | "signed" | "withdrawn" | "expired";
export type SignerStatus = "waiting" | "sent" | "viewed" | "signed" | "declined";

export type Template = Readonly<{ id: string; title: string; markdown: string; created_by: string; created_at: Date; updated_at: Date }>;

export type Contract = Readonly<{
  id: string;
  template_id: string | null;
  title: string;
  markdown: string;
  content_sha256: string;
  placeholders: Readonly<Record<string, Fill>>;
  field_defaults: Readonly<Record<string, string>>;
  status: ContractStatus;
  in_order: boolean;
  test: boolean;
  source: "dashboard" | "api";
  metadata: string;
  message: string;
  request_subject: string;
  webhook_url: string;
  owner_id: string;
  owner_name: string;
  owner_email: string;
  signed_key: string | null;
  signed_sha256: string | null;
  created_at: Date;
  sent_at: Date | null;
  signed_at: Date | null;
  expires_at: Date | null;
  closed_reason: string;
}>;

export type Signer = Readonly<{
  id: number;
  contract_id: string;
  position: number;
  name: string;
  email: string;
  company_name: string;
  send_email: boolean;
  redirect_url: string;
  status: SignerStatus;
  field_values: Readonly<Record<string, string>>;
  signature: string;
  signature_kind: "" | "drawn" | "typed";
  sent_at: Date | null;
  viewed_at: Date | null;
  signed_at: Date | null;
  reminded_at: Date | null;
  decline_reason: string;
  ip: string;
  user_agent: string;
}>;

export type Result<T> = Readonly<{ ok: true; value: T }> | Readonly<{ ok: false; errors: readonly string[] }>;

// ----- Reading input -----

const EMAIL = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/;
export const isEmail = (s: string) => s.length <= 254 && EMAIL.test(s);
export const isColor = (s: string) => /^#[0-9a-f]{6}$/i.test(s);
export const isHttpsUrl = (s: string) => /^https:\/\/[^\s/]+\.[^\s]+$/i.test(s) && s.length <= 500;
export const clean = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, " ").trim().slice(0, max) : typeof v === "number" ? String(v) : "");
const yes = (v: unknown) => v === true || v === "yes" || v === "true" || v === "on" || v === "1" || v === 1;

export const MAX_SIGNERS = 20;

export type SignerInput = Readonly<{ name: string; email: string; company_name: string; send_email: boolean; redirect_url: string }>;

// The fields of a new contract, read leniently from a form or a JSON body. contractProblems
// says what must change before it can be sent.
export type ContractInput = Readonly<{
  title: string;
  signers: readonly SignerInput[];
  in_order: boolean;
  placeholders: Readonly<Record<string, Fill>>;
  field_defaults: Readonly<Record<string, string>>;
  message: string;
  request_subject: string;
  expires_in_hours: number | null;
  metadata: string;
  webhook_url: string;
  test: boolean;
}>;

const signerFrom = (raw: unknown): SignerInput & { order: number } => {
  const r = (raw ?? {}) as Record<string, unknown>;
  const methods = r.signature_request_delivery_methods;
  return {
    name: clean(r.name, 120),
    email: clean(r.email, 254).toLowerCase(),
    company_name: clean(r.company_name, 120),
    // An empty list of delivery methods means "don't email them; I'll share the link myself".
    send_email: Array.isArray(methods) ? methods.includes("email") : r.send_email === undefined ? true : yes(r.send_email),
    redirect_url: clean(r.redirect_url, 500),
    order: Number(r.signing_order) || 0,
  };
};

const fillsFrom = (raw: unknown): Record<string, Fill> => {
  // A list in the eSignatures shape, or a plain object of key to text from a form.
  if (Array.isArray(raw))
    return Object.fromEntries(
      raw.flatMap((p: Record<string, unknown>): [string, Fill][] => {
        const key = clean(p?.placeholder_key, 80);
        if (!key) return [];
        return typeof p.replace_with_markdown === "string" ? [[key, { markdown: p.replace_with_markdown.slice(0, 20000) }]] : [[key, { text: clean(p.replace_with_text, 2000) }]];
      }),
    );
  if (raw && typeof raw === "object") return Object.fromEntries(Object.entries(raw as Record<string, unknown>).map(([k, v]) => [k.slice(0, 80), { text: clean(v, 2000) }]));
  return {};
};

const defaultsFrom = (raw: unknown): Record<string, string> =>
  Array.isArray(raw) ? Object.fromEntries(raw.flatMap((f: Record<string, unknown>) => (typeof f?.signer_field_id === "string" ? [[f.signer_field_id.slice(0, 60), clean(f.default_value, 500)]] : []))) : {};

export const readContractInput = (raw: Readonly<Record<string, unknown>>, fallbackTitle: string): ContractInput => {
  const signers = (Array.isArray(raw.signers) ? raw.signers : []).slice(0, MAX_SIGNERS).map(signerFrom);
  const ordered = signers.some((s) => s.order > 0);
  const hours = Number(raw.expires_in_hours);
  const emails = (raw.emails ?? {}) as Record<string, unknown>;
  return {
    title: clean(raw.title, 200) || fallbackTitle,
    signers: (ordered ? [...signers].sort((a, b) => (a.order || 999) - (b.order || 999)) : signers).map(({ order: _, ...s }) => s),
    in_order: ordered || yes(raw.in_order),
    placeholders: fillsFrom(raw.placeholder_fields ?? raw.placeholders),
    field_defaults: defaultsFrom(raw.signer_fields),
    message: clean(emails.signature_request_text ?? raw.message, 2000),
    request_subject: clean(emails.signature_request_subject, 200),
    expires_in_hours: raw.expires_in_hours !== undefined && Number.isFinite(hours) && hours > 0 ? Math.min(hours, 24 * 365) : null,
    metadata: clean(raw.metadata, 2000),
    webhook_url: clean(raw.custom_webhook_url, 500),
    test: yes(raw.test),
  };
};

// contractProblems lists, in words, what stops a contract going out.
export const contractProblems = (markdown: string, c: ContractInput): readonly string[] => {
  const parsed = parseContract(markdown);
  const need = signersNeeded(parsed.fields);
  const emails = c.signers.map((s) => s.email).filter(Boolean);
  return [
    ...(c.title ? [] : ["Give the contract a title."]),
    ...parsed.errors,
    ...missingPlaceholders(markdown, c.placeholders).map((k) => `Fill in ${k}.`),
    ...(c.signers.length >= need ? [] : [need === 1 ? "Add a signer." : `This template needs at least ${need} signers.`]),
    ...c.signers.flatMap((s, i) => [
      ...(s.name ? [] : [`Signer ${i + 1} needs a name.`]),
      ...(s.email ? (isEmail(s.email) ? [] : [`${s.name || `Signer ${i + 1}`} needs a valid email address.`]) : s.send_email ? [`${s.name || `Signer ${i + 1}`} needs an email address.`] : []),
      ...(s.redirect_url && !isHttpsUrl(s.redirect_url) ? [`The redirect for ${s.name || `signer ${i + 1}`} must be an https address.`] : []),
    ]),
    ...[...new Set(emails.filter((e, i) => emails.indexOf(e) !== i))].map((e) => `${e} is listed twice.`),
    ...(c.webhook_url && !isHttpsUrl(c.webhook_url) ? ["The webhook address must start with https://."] : []),
  ];
};

// ----- Who signs next -----

// whoseTurn names the signers who should have the contract now. In order, that is the first
// who has not signed; otherwise everyone who has not signed. Nobody after a decline.
export const whoseTurn = (inOrder: boolean, signers: readonly Signer[]): readonly Signer[] => {
  const pending = [...signers].sort((a, b) => a.position - b.position).filter((s) => s.status !== "signed");
  if (pending.some((s) => s.status === "declined")) return [];
  return inOrder ? pending.slice(0, 1) : pending;
};

export const statusAfterSigning = (signers: readonly Signer[]): ContractStatus => (signers.every((s) => s.status === "signed") ? "signed" : "sent");

export const expiryFrom = (sentAt: Date, days: number, hours: number | null): Date | null =>
  hours ? new Date(sentAt.getTime() + hours * 3_600_000) : days > 0 ? new Date(sentAt.getTime() + days * 86_400_000) : null;

export const isExpired = (c: Pick<Contract, "status" | "expires_at">, now: Date) => c.status === "sent" && !!c.expires_at && c.expires_at.getTime() <= now.getTime();

// What a signer's link shows.
export type LinkState = "sign" | "wait" | "signed" | "done" | "declined" | "withdrawn" | "expired";
export const linkState = (c: Pick<Contract, "status" | "in_order" | "closed_reason">, me: Signer, all: readonly Signer[]): LinkState => {
  if (c.status === "signed") return "done";
  if (me.status === "declined" || c.closed_reason === "declined") return "declined";
  if (c.status === "expired") return "expired";
  if (c.status !== "sent") return "withdrawn";
  if (me.status === "signed") return "signed";
  return whoseTurn(c.in_order, all).some((s) => s.id === me.id) ? "sign" : "wait";
};

// reminderDue: someone whose turn it is, who was emailed, has not signed and has not heard from
// us for `everyDays` days.
export const reminderDue = (s: Pick<Signer, "status" | "sent_at" | "reminded_at" | "send_email">, now: Date, everyDays: number) => {
  if (everyDays <= 0 || !s.send_email || !s.sent_at || (s.status !== "sent" && s.status !== "viewed")) return false;
  const last = Math.max(s.sent_at.getTime(), s.reminded_at?.getTime() ?? 0);
  return now.getTime() - last >= everyDays * 86_400_000 - 3_600_000;
};

// ----- Signatures -----

// A drawn or typed signature arrives as a PNG data URL from the signing page.
export const MAX_SIGNATURE_BYTES = 250_000;
const PNG_DATA_URL = /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/;
export const isSignatureImage = (v: unknown): v is string => typeof v === "string" && v.length <= MAX_SIGNATURE_BYTES && PNG_DATA_URL.test(v);

export const formatDate = (at: Date, timeZone: string) => at.toLocaleDateString("en-US", { day: "numeric", month: "long", year: "numeric", timeZone });
export const formatWhen = (at: Date, timeZone: string) =>
  at.toLocaleString("en-US", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true, timeZone, timeZoneName: "short" });

// ----- Audit trail -----

// Each event's hash covers the previous event's hash, so removing or editing any event breaks
// every hash after it. The first event of a contract chains from its id.
export type EventFacts = Readonly<{ contract_id: string; at: Date; action: string; actor: string; ip: string; user_agent: string; detail: string }>;
export const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
export const genesis = (contractId: string) => sha256(`contract:${contractId}`);
export const eventHash = (prev: string, e: EventFacts) =>
  sha256(JSON.stringify([prev, e.contract_id, e.at.toISOString(), e.action, e.actor, e.ip, e.user_agent, e.detail]));

// verifyChain answers the position of the first event whose hash does not follow, or -1.
export const verifyChain = (contractId: string, events: readonly (EventFacts & { prev_hash: string; hash: string })[]) =>
  events.findIndex((e, i) => e.prev_hash !== (i === 0 ? genesis(contractId) : events[i - 1].hash) || e.hash !== eventHash(e.prev_hash, e));

// ----- API keys -----

// keyFrom reads the key from whichever place the caller put it.
export const keyFrom = (authorization: string | undefined, query: string | undefined) => {
  const [scheme, value] = (authorization ?? "").split(/\s+/, 2);
  if (/^basic$/i.test(scheme ?? "") && value) return Buffer.from(value, "base64").toString("utf8").split(":")[0] ?? "";
  if (/^bearer$/i.test(scheme ?? "") && value) return value;
  return query ?? "";
};

// ----- Webhooks -----

// The receiver checks X-Signature-SHA256: the hex HMAC-SHA256 of the raw body under the webhook
// secret shown in Settings.
export const webhookSignature = (secret: string, body: string) => createHmac("sha256", secret).update(body).digest("hex");

export const WEBHOOK_EVENTS = [
  "contract-sent-to-signer",
  "contract-reminder-sent-to-signer",
  "signer-viewed-the-contract",
  "signer-signed",
  "signer-declined",
  "contract-signed",
  "contract-withdrawn",
] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

// ----- Words -----

export const ACTION_LABEL: Readonly<Record<string, string>> = {
  created: "Created",
  sent: "Sent for signing",
  emailed: "Email sent",
  viewed: "Opened",
  signed: "Signed",
  declined: "Declined",
  withdrawn: "Withdrawn",
  expired: "Expired",
  reminded: "Reminder sent",
  completed: "Signed by everyone",
  link_copied: "Link copied",
};

export type Tab = "all" | "waiting" | "signed" | "drafts" | "closed";
export const TABS: readonly Readonly<{ key: Tab; label: string }>[] = [
  { key: "all", label: "All" },
  { key: "waiting", label: "Waiting" },
  { key: "signed", label: "Signed" },
  { key: "drafts", label: "Drafts" },
  { key: "closed", label: "Closed" },
];
export const tabStatuses = (t: Tab): readonly ContractStatus[] =>
  t === "waiting" ? ["sent"] : t === "signed" ? ["signed"] : t === "drafts" ? ["draft"] : t === "closed" ? ["withdrawn", "expired"] : ["draft", "sent", "signed", "withdrawn", "expired"];

export const STATUS_LABEL: Readonly<Record<ContractStatus, string>> = { draft: "Draft", sent: "Waiting", signed: "Signed", withdrawn: "Withdrawn", expired: "Expired" };

// Each signer gets a color, used for their row and their fields.
export const SIGNER_COLORS = ["#e85d2a", "#2f6fdf", "#1f9d6b", "#9b4fd8", "#d4a017", "#d6407a", "#14919b", "#6b7280"] as const;
export const signerColor = (position: number) => SIGNER_COLORS[(Math.max(1, position) - 1) % SIGNER_COLORS.length];

// Ids: a letter for the kind, then 12 characters that are easy to read aloud.
const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
export const idFrom = (bytes: Uint8Array, prefix = "") => prefix + Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join("");
