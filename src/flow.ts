// What happens when a contract moves: creating and sending it, each view and signature,
// finishing, declining, withdrawing, reminders and expiry. The decisions come from model.ts;
// this file does the effects in order: write the rows, then tell people (email) and other
// systems (webhooks), then hand slow work to the queue. The dashboard and the API both come here.
import { belongsTo, fillPlaceholders, parseContract, shownValue } from "./contract.js";
import { demoOn } from "./demo.js";
import { completedEmail, declinedEmail, expiredEmail, reminderEmail, requestEmail, signedEmail, withdrawnEmail, type Facts, type Mail } from "./emails.js";
import { putFile, signedKey } from "./files.js";
import { pdfLink, signingLink } from "./links.js";
import {
  contractProblems,
  expiryFrom,
  isExpired,
  reminderDue,
  sha256,
  statusAfterSigning,
  webhookSignature,
  whoseTurn,
  type Contract,
  type ContractInput,
  type Result,
  type Signer,
  type WebhookEvent,
} from "./model.js";
import { contractPdf } from "./pdf.js";
import * as store from "./store.js";
import { baseUrl, dispatch, log, whiskApi } from "./whisk.js";

// ----- Email -----

const EMAIL_WHAT: Readonly<Record<string, string>> = {
  request: "Signing request",
  reminder: "Reminder",
  signed: "Signature notice",
  completed: "Signed copy",
  declined: "Decline notice",
  withdrawn: "Withdrawal notice",
  expired: "Expiration notice",
};

// email writes a message down, then sends it through the queue. In the demo it is written down
// and never sent.
export const email = async (kind: string, contractId: string | null, message: Mail | Promise<Mail>) => {
  try {
    const m = await message;
    const id = await store.queueEmail({ contract_id: contractId, kind, ...m, status: demoOn() ? "demo" : "pending" });
    if (contractId) await store.logEvent(contractId, "emailed", { actor: "system" }, `${EMAIL_WHAT[kind] ?? kind} to ${m.to}`);
    if (!demoOn()) await dispatch("email.send", { email_id: id }, `email-${id}`, () => sendEmailNow(id));
  } catch (err) {
    log.error({ err: String(err), kind }, "could not queue an email");
  }
};

// sendEmailNow sends one recorded message through Whisk email. It throws on failure so the
// queue retries; the function's failure handler marks the last failure.
export const sendEmailNow = async (id: number, markFailure = true) => {
  const e = await store.emailById(id);
  if (!e || e.status !== "pending") return;
  try {
    const s = await store.settings();
    await whiskApi("/email/send", { to: e.to_email, subject: e.subject, html: e.html, text: e.text, reply_to: s.reply_to || undefined });
    await store.markEmail(id, "sent");
  } catch (err) {
    if (markFailure) await store.markEmail(id, "failed", String((err as Error).message ?? err));
    throw err;
  }
};

// ----- The contract as other systems see it -----

export const signerJson = (s: store.Settings, c: Contract, r: Signer) => {
  const fields = parseContract(c.markdown).fields.filter((f) => r.field_values[f.id] !== undefined);
  return {
    id: String(r.id),
    name: r.name,
    email: r.email,
    company_name: r.company_name,
    signing_order: r.position,
    status: r.status,
    sign_page_url: signingLink(s.secret, r.id),
    viewed_at: r.viewed_at,
    signed_at: r.signed_at,
    decline_reason: r.decline_reason || undefined,
    signer_field_values: Object.fromEntries(fields.map((f) => [f.id, r.field_values[f.id]])),
    signer_field_labels: Object.fromEntries(fields.map((f) => [f.id, `${f.label}: ${shownValue(f, r.field_values[f.id])}`])),
  };
};

export const contractJson = (s: store.Settings, c: Contract, signers: readonly Signer[], now = new Date()) => ({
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
  contract_pdf_url: c.signed_key ? pdfLink(s.secret, c.id, now) : undefined,
  contract_pdf_sha256: c.signed_sha256 ?? undefined,
  dashboard_url: `${baseUrl()}/c/${c.id}`,
  signers: signers.map((r) => signerJson(s, c, r)),
});

// ----- Webhooks -----

// emit records one delivery for each webhook address (the one in Settings and the contract's
// own) and queues it. In the demo nothing leaves the app. It never fails the caller.
export const emit = async (event: WebhookEvent, contractId: string, signer?: Signer, extra: Record<string, unknown> = {}) => {
  try {
    const [s, c, all] = await Promise.all([store.settings(), store.contractById(contractId), store.signers(contractId)]);
    if (!c) return;
    const urls = [...new Set([s.webhook_url, c.webhook_url].filter(Boolean))];
    if (urls.length === 0) return;
    const me = signer ? all.find((r) => r.id === signer.id) ?? signer : undefined;
    const payload = { status: event, data: { ...extra, contract: contractJson(s, c, all), ...(me ? { signer: signerJson(s, c, me) } : {}) } };
    for (const url of urls) {
      const id = await store.recordDelivery(contractId, url, event, payload, demoOn() ? "demo" : "pending");
      if (!demoOn()) await dispatch("webhook.deliver", { delivery_id: id }, `delivery-${id}`, () => deliverWebhookNow(id));
    }
  } catch (err) {
    log.error({ err: String(err), event }, "could not queue a webhook");
  }
};

// deliverWebhookNow posts one delivery. Anything but a 2xx answer throws, so the queue retries
// with backoff; redirects are not followed.
export const deliverWebhookNow = async (id: number) => {
  const d = await store.deliveryById(id);
  if (!d || d.status !== "pending") return;
  const s = await store.settings();
  const body = JSON.stringify(d.payload);
  let status: number | null = null;
  let error = "";
  try {
    const res = await fetch(d.url, {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(15_000),
      headers: { "content-type": "application/json", "user-agent": "whisk-sign-webhooks/1", "x-signature-sha256": webhookSignature(s.webhook_secret, body) },
      body,
    });
    status = res.status;
    if (!res.ok) error = `The receiver answered ${res.status}.`;
    await res.body?.cancel().catch(() => undefined);
  } catch (err) {
    error = (err as Error).name === "TimeoutError" ? "No answer within 15 seconds." : `Could not connect: ${(err as Error).message}`;
  }
  await store.deliveryAttempt(id, status, error);
  if (error) throw new Error(error);
};

// ----- Creating and sending -----

const facts = (c: Contract): Facts => ({ title: c.title, owner: c.owner_name || c.owner_email, message: c.message, subject: c.request_subject, expiresAt: c.expires_at });
const dashboardLink = (c: Contract) => `${baseUrl()}/c/${c.id}`;

// tell sends the request to the signers whose turn it is: an email unless they get their link
// another way, and a webhook either way.
const tell = async (s: store.Settings, c: Contract, who: readonly Signer[]) => {
  await Promise.all(who.map((r) => (r.send_email && r.email ? email("request", c.id, requestEmail(s, facts(c), r.email, signingLink(s.secret, r.id))) : undefined)));
  for (const r of who) await emit("contract-sent-to-signer", c.id, r);
};

export type Owner = Readonly<{ id: string; name: string; email: string }>;

// saveContract writes a draft from the input. With send, it also goes out, if nothing stops it.
export const saveContract = async (
  id: string,
  template: Readonly<{ id: string | null; markdown: string }>,
  given: ContractInput,
  o: Readonly<{ owner: Owner; source: "dashboard" | "api"; send: boolean; who: store.Actor }>,
): Promise<Result<Contract>> => {
  // {{business_name}} fills itself from Settings unless the sender gave it.
  const s = await store.settings();
  const input: ContractInput = { ...given, placeholders: { business_name: { text: s.business_name }, ...given.placeholders } };
  if (o.send) {
    const problems = contractProblems(template.markdown, input);
    if (problems.length) return { ok: false, errors: problems };
  }
  const saved = await store.saveDraft(
    {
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
    },
    o.who,
  );
  if (!saved) return { ok: false, errors: ["This contract has already been sent, so it can't be changed."] };
  const draft = (await store.contractById(id))!;
  return o.send ? sendContract(draft, input.expires_in_hours, o.who) : { ok: true, value: draft };
};

// sendContract fills in the placeholders, freezes the text and its hash, and sends it.
export const sendContract = async (draft: Contract, expiresInHours: number | null, who: store.Actor): Promise<Result<Contract>> => {
  const s = await store.settings();
  const all = await store.signers(draft.id);
  const problems = contractProblems(draft.markdown, {
    title: draft.title,
    signers: all,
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
  if (problems.length) return { ok: false, errors: problems };
  const markdown = fillPlaceholders(draft.markdown, draft.placeholders);
  const first = whoseTurn(draft.in_order, all);
  if (!(await store.send(draft.id, markdown, sha256(markdown), first.map((r) => r.id), expiryFrom(new Date(), s.expiry_days, expiresInHours), who)))
    return { ok: false, errors: ["This contract has already been sent."] };
  const sent = (await store.contractById(draft.id))!;
  await tell(s, sent, first);
  return { ok: true, value: sent };
};

export const resend = async (c: Contract, r: Signer, who: store.Actor) => {
  const s = await store.settings();
  await store.reminded(r, who);
  if (r.send_email && r.email) await email("reminder", c.id, reminderEmail(s, facts(c), r.email, signingLink(s.secret, r.id)));
  await emit("contract-reminder-sent-to-signer", c.id, r);
};

// ----- Signing -----

export const viewed = (c: Contract, r: Signer, who: store.Actor) =>
  store.markViewed(r, who).then((first) => (first ? emit("signer-viewed-the-contract", c.id, r) : undefined));

// mineFor: the fields a signer fills in, with any defaults the sender gave.
export const fieldsFor = (c: Contract, r: Pick<Signer, "position">, count: number) => parseContract(c.markdown).fields.filter((f) => belongsTo(f, r.position, count));

export const signedBy = (all: readonly Signer[]) => statusAfterSigning(all) === "signed";

// afterSigning runs once a signer's answers are stored: the next signers in order get their
// request, the sender hears about it, and a finished contract gets its signed PDF.
export const afterSigning = async (c: Contract, signer: Signer, all: readonly Signer[]) => {
  const s = await store.settings();
  await emit("signer-signed", c.id, signer);
  if (signedBy(all)) return dispatch("contract.finish", { contract_id: c.id }, `finish-${c.id}`, () => finishContract(c.id));
  const next = whoseTurn(c.in_order, all).filter((r) => r.status === "waiting");
  await store.markTurn(next.map((r) => r.id));
  await tell(s, c, next);
  if (c.owner_email) await email("signed", c.id, signedEmail(s, c.title, c.owner_email, signer.name, all.filter((r) => r.status !== "signed").length, dashboardLink(c)));
};

// finishContract makes the signed PDF and sends everyone their copy. Safe to run twice: a
// contract that already has its signed PDF is left alone.
export const finishContract = async (contractId: string) => {
  const c = await store.contractById(contractId);
  if (!c || c.status !== "signed" || c.signed_key) return;
  const [s, all, events] = await Promise.all([store.settings(), store.signers(contractId), store.events(contractId)]);
  const bytes = await contractPdf({ contract: c, signers: all, events, settings: s, verifyUrl: `${baseUrl()}/verify` });
  const key = signedKey(contractId);
  await putFile(key, bytes);
  await store.setSigned(contractId, key, sha256(bytes));
  await Promise.all([
    ...all.filter((r) => r.email).map((r) => email("completed", contractId, completedEmail(s, c.title, r.email, `${signingLink(s.secret, r.id)}/signed.pdf`, false))),
    ...(c.owner_email && !all.some((r) => r.email === c.owner_email) ? [email("completed", contractId, completedEmail(s, c.title, c.owner_email, dashboardLink(c), true))] : []),
  ]);
  await emit("contract-signed", contractId);
};

export const declined = async (c: Contract, r: Signer, reason: string) => {
  const s = await store.settings();
  await emit("signer-declined", c.id, r, { reason_for_decline: reason });
  await emit("contract-withdrawn", c.id);
  if (c.owner_email) await email("declined", c.id, declinedEmail(s, c.title, c.owner_email, r.name, reason, dashboardLink(c)));
};

export const withdraw = async (c: Contract, reason: string, who: store.Actor) => {
  if (!(await store.close(c.id, "withdrawn", reason, who))) return false;
  const s = await store.settings();
  const told = (await store.signers(c.id)).filter((r) => r.sent_at && r.status !== "signed" && r.send_email && r.email);
  await Promise.all(told.map((r) => email("withdrawn", c.id, withdrawnEmail(s, c.title, r.email, c.owner_name || c.owner_email, reason))));
  await emit("contract-withdrawn", c.id);
  return true;
};

// daily expires overdue contracts and reminds people whose turn it is. Run by the daily
// function; each contract is its own small piece of work.
export const daily = async (now = new Date()) => {
  const s = await store.settings();
  const open = await store.openContracts();
  const results = await Promise.all(
    open.map(async (c) => {
      if (isExpired(c, now)) {
        if ((await store.close(c.id, "expired", "", { actor: "system" })) && c.owner_email) await email("expired", c.id, expiredEmail(s, c.title, c.owner_email, dashboardLink(c)));
        return { expired: 1, reminded: 0 };
      }
      const due = whoseTurn(c.in_order, await store.signers(c.id)).filter((r) => reminderDue(r, now, s.reminder_days));
      await Promise.all(due.map((r) => resend(c, r, { actor: "system" })));
      return { expired: 0, reminded: due.length };
    }),
  );
  return results.reduce((a, b) => ({ expired: a.expired + b.expired, reminded: a.reminded + b.reminded }), { expired: 0, reminded: 0 });
};
