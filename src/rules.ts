import { belongsTo, parseContract, shownValue } from "./contract.js";
import type { Facts } from "./emails.js";
import { pdfLink, signingLink } from "./links.js";
import { isExpired, linkState, statusAfterSigning, type Contract, type ContractInput, type LinkState, type Signer, type WebhookEvent } from "./model.js";
import type * as store from "./store.js";

export type Owner = Readonly<{ id: string; name: string; email: string }>;

export const signerJson = (base: string, s: store.Settings, c: Contract, r: Signer) => {
  const fields = parseContract(c.markdown).fields.filter((f) => r.field_values[f.id] !== undefined);
  return {
    id: String(r.id),
    name: r.name,
    email: r.email,
    company_name: r.company_name,
    signing_order: r.position,
    status: r.status,
    sign_page_url: signingLink(base, s.secret, r.id),
    viewed_at: r.viewed_at,
    signed_at: r.signed_at,
    decline_reason: r.decline_reason || undefined,
    signer_field_values: Object.fromEntries(fields.map((f) => [f.id, r.field_values[f.id]])),
    signer_field_labels: Object.fromEntries(fields.map((f) => [f.id, `${f.label}: ${shownValue(f, r.field_values[f.id])}`])),
  };
};

export const dashboardLink = (base: string, c: Contract) => `${base}/c/${c.id}`;

export const contractJson = (base: string, s: store.Settings, c: Contract, signers: readonly Signer[], now: Date) => ({
  id: c.id,
  status: c.status,
  title: c.title,
  template_id: c.template_id,
  metadata: c.metadata,
  source: c.source,
  test: c.test ? "yes" : "no",
  created_at: c.created_at,
  sent_at: c.sent_at,
  signed_at: c.signed_at,
  expires_at: c.expires_at,
  withdrawn_reason: c.status === "withdrawn" ? c.closed_reason || undefined : undefined,
  content_sha256: c.content_sha256 || undefined,
  contract_pdf_url: c.signed_key ? pdfLink(base, s.secret, c.id, now) : undefined,
  contract_pdf_sha256: c.signed_sha256 ?? undefined,
  dashboard_url: dashboardLink(base, c),
  signers: signers.map((r) => signerJson(base, s, c, r)),
});

export const webhookUrls = (s: store.Settings, c: Contract) => [...new Set([s.webhook_url, c.webhook_url].filter(Boolean))];

export const webhookPayload = (
  o: Readonly<{ event: WebhookEvent; base: string; settings: store.Settings; contract: Contract; signers: readonly Signer[]; signer?: Signer; extra: Record<string, unknown>; now: Date }>,
) => {
  const me = o.signer ? o.signers.find((r) => r.id === o.signer!.id) ?? o.signer : undefined;
  const contract = contractJson(o.base, o.settings, o.contract, o.signers, o.now);
  return { status: o.event, data: { ...o.extra, contract, ...(me ? { signer: signerJson(o.base, o.settings, o.contract, me) } : {}) } };
};

const EMAIL_WHAT: Readonly<Record<string, string>> = {
  request: "Signing request",
  reminder: "Reminder",
  signed: "Signature notice",
  completed: "Signed copy",
  declined: "Decline notice",
  withdrawn: "Withdrawal notice",
  expired: "Expiration notice",
};

export const emailNote = (kind: string, to: string) => `${EMAIL_WHAT[kind] ?? kind} to ${to}`;

export const emailStatus = (demo: boolean) => (demo ? "demo" : "pending");

export const stillPending = <T extends Readonly<{ status: string }>>(row: T | undefined): T | undefined => (row?.status === "pending" ? row : undefined);

export const answered = (res: Readonly<{ status: number; ok: boolean }>) => ({ status: res.status, error: res.ok ? "" : `The receiver answered ${res.status}.` });

export const unanswered = (err: Error) => ({ status: null, error: err.name === "TimeoutError" ? "No answer within 15 seconds." : `Could not connect: ${err.message}` });

export const facts = (c: Contract): Facts => ({ title: c.title, owner: c.owner_name || c.owner_email, message: c.message, subject: c.request_subject, expiresAt: c.expires_at });

export const emailable = (who: readonly Signer[]) => who.filter((r) => r.send_email && r.email);

export const contractDraft = (
  id: string,
  template: Readonly<{ id: string | null; markdown: string }>,
  input: ContractInput,
  o: Readonly<{ owner: Owner; source: "dashboard" | "api" }>,
): store.Draft => ({
  id,
  templateId: template.id,
  title: input.title,
  markdown: template.markdown,
  placeholders: input.placeholders,
  fieldDefaults: input.field_defaults,
  inOrder: input.in_order,
  test: input.test,
  source: o.source,
  metadata: input.metadata,
  message: input.message,
  requestSubject: input.request_subject,
  webhookUrl: input.webhook_url,
  owner: o.owner,
  signers: input.signers,
});

export const withBusinessName = (given: ContractInput, businessName: string): ContractInput => ({
  ...given,
  placeholders: { business_name: { text: businessName }, ...given.placeholders },
});

export const inputOfDraft = (draft: Contract, signers: readonly Signer[], expiresInHours: number | null): ContractInput => ({
  title: draft.title,
  signers,
  in_order: draft.in_order,
  placeholders: draft.placeholders,
  field_defaults: draft.field_defaults,
  message: draft.message,
  request_subject: draft.request_subject,
  expires_in_hours: expiresInHours,
  metadata: draft.metadata,
  webhook_url: draft.webhook_url,
  test: draft.test,
});

export const fieldsFor = (c: Contract, r: Pick<Signer, "position">, count: number) => parseContract(c.markdown).fields.filter((f) => belongsTo(f, r.position, count));

export const signedBy = (all: readonly Signer[]) => statusAfterSigning(all) === "signed";

export const unsignedCount = (all: readonly Signer[]) => all.filter((r) => r.status !== "signed").length;

export const waiting = (all: readonly Signer[]) => all.filter((r) => r.status === "waiting");

export const awaitingPdf = (c: Contract | undefined): Contract | undefined => (c && c.status === "signed" && !c.signed_key ? c : undefined);

export const ownerNeedsCopy = (c: Contract, all: readonly Signer[]) => !!c.owner_email && !all.some((r) => r.email === c.owner_email);

export const toldOfWithdrawal = (all: readonly Signer[]) => all.filter((r) => r.sent_at && r.status !== "signed" && r.send_email && r.email);

export type Tally = Readonly<{ expired: number; reminded: number }>;
export const tally = (results: readonly Tally[]): Tally => results.reduce((a, b) => ({ expired: a.expired + b.expired, reminded: a.reminded + b.reminded }), { expired: 0, reminded: 0 });

export const stateFor = (c: Contract, me: Signer, all: readonly Signer[], now: Date): LinkState => (isExpired(c, now) ? "expired" : linkState(c, me, all));

export const canSignNow = (state: LinkState) => state === "sign";
