//purity:shell
import { fillPlaceholders } from "./contract.js";
import { demoOn } from "./demo.js";
import { completedEmail, declinedEmail, expiredEmail, reminderEmail, requestEmail, signedEmail, withdrawnEmail, type Mail } from "./emails.js";
import { putFile, signedKey } from "./files.js";
import { signingLink } from "./links.js";
import { postJson } from "./outbound.js";
import { contractProblems, expiryFrom, isExpired, reminderDue, sha256, webhookSignature, whoseTurn, type Contract, type ContractInput, type Result, type Signer, type WebhookEvent } from "./model.js";
import { contractPdf } from "./pdf.js";
import {
  answered,
  awaitingPdf,
  contractDraft,
  dashboardLink,
  emailable,
  emailNote,
  emailStatus,
  facts,
  inputOfDraft,
  ownerNeedsCopy,
  signedBy,
  stillPending,
  tally,
  toldOfWithdrawal,
  unanswered,
  unsignedCount,
  waiting,
  webhookPayload,
  webhookUrls,
  withBusinessName,
  type Owner,
} from "./rules.js";
import * as store from "./store.js";
import { baseUrl, dispatch, log, whiskApi } from "./whisk.js";

export const email = async (kind: string, contractId: string | null, message: Mail | Promise<Mail>) => {
  try {
    const m = await message;
    const id = await store.queueEmail({ contract_id: contractId, kind, ...m, status: emailStatus(demoOn) });
    if (contractId) await store.logEvent(contractId, "emailed", { actor: "system" }, emailNote(kind, m.to));
    if (!demoOn) await dispatch("email.send", { email_id: id }, `email-${id}`, () => sendEmailNow(id));
  } catch (err) {
    log.error({ err: String(err), kind }, "could not queue an email");
  }
};

export const sendEmailNow = async (id: number, markFailure = true) => {
  const e = stillPending(await store.emailById(id));
  if (!e) return;
  try {
    const s = await store.settings();
    await whiskApi("/email/send", { to: e.to_email, subject: e.subject, html: e.html, text: e.text, reply_to: s.reply_to || undefined });
    await store.markEmail(id, "sent");
  } catch (err) {
    if (markFailure) await store.markEmail(id, "failed", String((err as Error).message ?? err));
    throw err;
  }
};

export const emit = async (event: WebhookEvent, contractId: string, signer?: Signer, extra: Record<string, unknown> = {}) => {
  try {
    const [s, c, all] = await Promise.all([store.settings(), store.contractById(contractId), store.signers(contractId)]);
    if (!c) return;
    const urls = webhookUrls(s, c);
    if (!urls.length) return;
    const payload = webhookPayload({ event, base: baseUrl(), settings: s, contract: c, signers: all, signer, extra, now: new Date() });
    for (const url of urls) {
      const id = await store.recordDelivery(contractId, url, event, payload, emailStatus(demoOn));
      if (!demoOn) await dispatch("webhook.deliver", { delivery_id: id }, `delivery-${id}`, () => deliverWebhookNow(id));
    }
  } catch (err) {
    log.error({ err: String(err), event }, "could not queue a webhook");
  }
};

const post = async (url: string, secret: string, body: string) => {
  try {
    const headers = { "content-type": "application/json", "user-agent": "whisk-sign-webhooks/1", "x-signature-sha256": webhookSignature(secret, body) };
    return answered(await postJson(url, headers, body, 15_000));
  } catch (err) {
    return unanswered(err as Error);
  }
};

export const deliverWebhookNow = async (id: number) => {
  const d = stillPending(await store.deliveryById(id));
  if (!d) return;
  const s = await store.settings();
  const { status, error } = await post(d.url, s.webhook_secret, JSON.stringify(d.payload));
  await store.deliveryAttempt(id, status, error);
  if (error) throw new Error(error);
};

const tell = async (s: store.Settings, c: Contract, who: readonly Signer[]) => {
  await Promise.all(emailable(who).map((r) => email("request", c.id, requestEmail(s, facts(c), r.email, signingLink(baseUrl(), s.secret, r.id)))));
  for (const r of who) await emit("contract-sent-to-signer", c.id, r);
};

export const saveContract = async (
  id: string,
  template: Readonly<{ id: string | null; markdown: string }>,
  given: ContractInput,
  o: Readonly<{ owner: Owner; source: "dashboard" | "api"; send: boolean; who: store.Actor }>,
): Promise<Result<Contract>> => {
  const s = await store.settings();
  const input = withBusinessName(given, s.business_name);
  const problems = o.send ? contractProblems(template.markdown, input) : [];
  if (problems.length) return { ok: false, errors: problems };
  const saved = await store.saveDraft(contractDraft(id, template, input, o), o.who);
  if (!saved) return { ok: false, errors: ["This contract has already been sent, so it can't be changed."] };
  const draft = (await store.contractById(id))!;
  return o.send ? sendContract(draft, input.expires_in_hours, o.who) : { ok: true, value: draft };
};

export const sendContract = async (draft: Contract, expiresInHours: number | null, who: store.Actor): Promise<Result<Contract>> => {
  const s = await store.settings();
  const all = await store.signers(draft.id);
  const problems = contractProblems(draft.markdown, inputOfDraft(draft, all, expiresInHours));
  if (problems.length) return { ok: false, errors: problems };
  const markdown = fillPlaceholders(draft.markdown, draft.placeholders);
  const first = whoseTurn(draft.in_order, all);
  const claimed = await store.send(draft.id, markdown, sha256(markdown), first.map((r) => r.id), expiryFrom(new Date(), s.expiry_days, expiresInHours), who);
  if (!claimed) return { ok: false, errors: ["This contract has already been sent."] };
  const sent = (await store.contractById(draft.id))!;
  await tell(s, sent, first);
  return { ok: true, value: sent };
};

export const resend = async (c: Contract, r: Signer, who: store.Actor) => {
  const s = await store.settings();
  await store.reminded(r, who);
  if (r.send_email && r.email) await email("reminder", c.id, reminderEmail(s, facts(c), r.email, signingLink(baseUrl(), s.secret, r.id)));
  await emit("contract-reminder-sent-to-signer", c.id, r);
};

export const viewed = (c: Contract, r: Signer, who: store.Actor) =>
  store.markViewed(r, who).then((first) => (first ? emit("signer-viewed-the-contract", c.id, r) : undefined));

export const afterSigning = async (c: Contract, signer: Signer, all: readonly Signer[]) => {
  const s = await store.settings();
  await emit("signer-signed", c.id, signer);
  const complete = signedBy(all);
  if (complete) return dispatch("contract.finish", { contract_id: c.id }, `finish-${c.id}`, () => finishContract(c.id));
  const next = waiting(whoseTurn(c.in_order, all));
  await store.markTurn(next.map((r) => r.id));
  await tell(s, c, next);
  if (c.owner_email) await email("signed", c.id, signedEmail(s, c.title, c.owner_email, signer.name, unsignedCount(all), dashboardLink(baseUrl(), c)));
};

export const finishContract = async (contractId: string) => {
  const c = awaitingPdf(await store.contractById(contractId));
  if (!c) return;
  const [s, all, events] = await Promise.all([store.settings(), store.signers(contractId), store.events(contractId)]);
  const bytes = await contractPdf({ contract: c, signers: all, events, settings: s, verifyUrl: `${baseUrl()}/verify` });
  const key = signedKey(contractId);
  await putFile(key, bytes);
  await store.setSigned(contractId, key, sha256(bytes));
  const ownerCopy = ownerNeedsCopy(c, all);
  await Promise.all([
    ...all.filter((r) => r.email).map((r) => email("completed", contractId, completedEmail(s, c.title, r.email, `${signingLink(baseUrl(), s.secret, r.id)}/signed.pdf`, false))),
    ...(ownerCopy ? [email("completed", contractId, completedEmail(s, c.title, c.owner_email, dashboardLink(baseUrl(), c), true))] : []),
  ]);
  await emit("contract-signed", contractId);
};

export const declined = async (c: Contract, r: Signer, reason: string) => {
  const s = await store.settings();
  await emit("signer-declined", c.id, r, { reason_for_decline: reason });
  await emit("contract-withdrawn", c.id);
  if (c.owner_email) await email("declined", c.id, declinedEmail(s, c.title, c.owner_email, r.name, reason, dashboardLink(baseUrl(), c)));
};

export const withdraw = async (c: Contract, reason: string, who: store.Actor) => {
  const closed = await store.close(c.id, "withdrawn", reason, who);
  if (!closed) return false;
  const s = await store.settings();
  const told = toldOfWithdrawal(await store.signers(c.id));
  await Promise.all(told.map((r) => email("withdrawn", c.id, withdrawnEmail(s, c.title, r.email, c.owner_name || c.owner_email, reason))));
  await emit("contract-withdrawn", c.id);
  return true;
};

const expire = async (s: store.Settings, c: Contract) => {
  const closed = await store.close(c.id, "expired", "", { actor: "system" });
  if (closed && c.owner_email) await email("expired", c.id, expiredEmail(s, c.title, c.owner_email, dashboardLink(baseUrl(), c)));
  return { expired: 1, reminded: 0 };
};

const remind = async (s: store.Settings, c: Contract, now: Date) => {
  const due = whoseTurn(c.in_order, await store.signers(c.id)).filter((r) => reminderDue(r, now, s.reminder_days));
  await Promise.all(due.map((r) => resend(c, r, { actor: "system" })));
  return { expired: 0, reminded: due.length };
};

export const daily = async (now = new Date()) => {
  const s = await store.settings();
  const open = await store.openContracts();
  const results = await Promise.all(
    open.map((c) => {
      const expired = isExpired(c, now);
      return expired ? expire(s, c) : remind(s, c, now);
    }),
  );
  return tally(results);
};
