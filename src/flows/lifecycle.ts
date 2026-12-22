import { fillPlaceholders } from "../contract.js";
import { completedEmail, declinedEmail, expiredEmail, reminderEmail, requestEmail, signedEmail, withdrawnEmail, type Mail } from "../emails.js";
import { inTurn } from "../inturn.js";
import { signingLink } from "../links.js";
import { contractProblems, expiryFrom, isExpired, reminderDue, sha256, webhookSignature, whoseTurn, type Contract, type ContractInput, type Result, type Signer, type WebhookEvent } from "../model.js";
import type { Certificate } from "../pdflayout.js";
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
  type Tally,
} from "../rules.js";
import type * as store from "../store.js";

type Stored =
  | "close"
  | "contractById"
  | "deliveryAttempt"
  | "deliveryById"
  | "emailById"
  | "events"
  | "logEvent"
  | "markEmail"
  | "markTurn"
  | "markViewed"
  | "openContracts"
  | "queueEmail"
  | "recordDelivery"
  | "reminded"
  | "saveDraft"
  | "send"
  | "setSigned"
  | "settings"
  | "signers";

export type LifecycleIo = Pick<typeof store, Stored> & {
  demo: boolean;
  dispatch: (name: string, data: Record<string, unknown>, dedupe: string, run: () => Promise<unknown>) => Promise<void>;
  whiskApi: (path: string, body: unknown) => Promise<unknown>;
  post: (url: string, headers: Record<string, string>, body: string, timeoutMs: number) => Promise<{ status: number; ok: boolean }>;
  putFile: (key: string, bytes: Uint8Array) => Promise<void>;
  signedKey: (contractId: string) => string;
  contractPdf: (certificate: Certificate) => Promise<Uint8Array>;
  all: <T>(items: readonly Promise<T>[]) => Promise<T[]>;
  settingsContractSigners: (contractId: string) => Promise<[store.Settings, Contract | undefined, readonly Signer[]]>;
  settingsSignersEvents: (contractId: string) => Promise<[store.Settings, readonly Signer[], readonly store.EventRow[]]>;
  baseUrl: () => string;
  now: () => Date;
  logError: (detail: object, message: string) => void;
};

const nothing = () => Promise.resolve();

export const email = (io: LifecycleIo, kind: string, contractId: string | null, message: Mail | Promise<Mail>): Promise<void> =>
  Promise.resolve(message)
    .then((m) =>
      io.queueEmail({ contract_id: contractId, kind, ...m, status: emailStatus(io.demo) }).then((id) =>
        (contractId ? io.logEvent(contractId, "emailed", { actor: "system" }, emailNote(kind, m.to)) : nothing()).then(() =>
          io.demo ? undefined : io.dispatch("email.send", { email_id: id }, `email-${id}`, () => sendEmailNow(io, id)),
        ),
      ),
    )
    .then(nothing)
    .catch((err: unknown) => io.logError({ err: String(err), kind }, "could not queue an email"));

export const sendEmailNow = (io: LifecycleIo, id: number, markFailure = true): Promise<void> =>
  io.emailById(id).then((row) => {
    const e = stillPending(row);
    if (!e) return undefined;
    return io
      .settings()
      .then((s) => io.whiskApi("/email/send", { to: e.to_email, subject: e.subject, html: e.html, text: e.text, reply_to: s.reply_to || undefined }))
      .then(() => io.markEmail(id, "sent"))
      .then(nothing)
      .catch((err: unknown) => (markFailure ? io.markEmail(id, "failed", String((err as Error).message ?? err)) : nothing()).then(() => Promise.reject(err)));
  });

export const emit = (io: LifecycleIo, event: WebhookEvent, contractId: string, signer?: Signer, extra: Record<string, unknown> = {}): Promise<void> =>
  io
    .settingsContractSigners(contractId)
    .then(([s, c, all]) => {
      if (!c) return undefined;
      const urls = webhookUrls(s, c);
      if (!urls.length) return undefined;
      const payload = webhookPayload({ event, base: io.baseUrl(), settings: s, contract: c, signers: all, signer, extra, now: io.now() });
      return inTurn(urls, (url) =>
        io
          .recordDelivery(contractId, url, event, payload, emailStatus(io.demo))
          .then((id) => (io.demo ? undefined : io.dispatch("webhook.deliver", { delivery_id: id }, `delivery-${id}`, () => deliverWebhookNow(io, id)))),
      ).then(nothing);
    })
    .catch((err: unknown) => io.logError({ err: String(err), event }, "could not queue a webhook"));

const post = (io: LifecycleIo, url: string, secret: string, body: string) =>
  nothing()
    .then(() => {
      const headers = { "content-type": "application/json", "user-agent": "whisk-sign-webhooks/1", "x-signature-sha256": webhookSignature(secret, body) };
      return io.post(url, headers, body, 15_000);
    })
    .then(answered)
    .catch((err: unknown) => unanswered(err as Error));

export const deliverWebhookNow = (io: LifecycleIo, id: number): Promise<void> =>
  io.deliveryById(id).then((row) => {
    const d = stillPending(row);
    if (!d) return undefined;
    return io.settings().then((s) =>
      post(io, d.url, s.webhook_secret, JSON.stringify(d.payload)).then(({ status, error }) =>
        io.deliveryAttempt(id, status, error).then(() => (error ? Promise.reject(new Error(error)) : undefined)),
      ),
    );
  });

const requestSignature = (io: LifecycleIo, s: store.Settings, c: Contract, r: Signer) =>
  email(io, "request", c.id, requestEmail(s, facts(c), r.email, signingLink(io.baseUrl(), s.secret, r.id)));

const tell = (io: LifecycleIo, s: store.Settings, c: Contract, who: readonly Signer[]) =>
  io
    .all(emailable(who).map((r) => requestSignature(io, s, c, r)))
    .then(() => inTurn(who, (r) => emit(io, "contract-sent-to-signer", c.id, r)))
    .then(nothing);

export const saveContract = (
  io: LifecycleIo,
  id: string,
  template: Readonly<{ id: string | null; markdown: string }>,
  given: ContractInput,
  o: Readonly<{ owner: Owner; source: "dashboard" | "api"; send: boolean; who: store.Actor }>,
): Promise<Result<Contract>> =>
  io.settings().then((s): Promise<Result<Contract>> => {
    const input = withBusinessName(given, s.business_name);
    const problems = o.send ? contractProblems(template.markdown, input) : [];
    if (problems.length) return Promise.resolve({ ok: false, errors: problems });
    return io.saveDraft(contractDraft(id, template, input, o), o.who).then((saved): Promise<Result<Contract>> => {
      if (!saved) return Promise.resolve({ ok: false, errors: ["This contract has already been sent, so it can't be changed."] });
      return io.contractById(id).then((draft): Promise<Result<Contract>> => (o.send ? sendContract(io, draft!, input.expires_in_hours, o.who) : Promise.resolve({ ok: true, value: draft! })));
    });
  });

export const sendContract = (io: LifecycleIo, draft: Contract, expiresInHours: number | null, who: store.Actor): Promise<Result<Contract>> =>
  io.settings().then((s) =>
    io.signers(draft.id).then((all): Promise<Result<Contract>> => {
      const problems = contractProblems(draft.markdown, inputOfDraft(draft, all, expiresInHours));
      if (problems.length) return Promise.resolve({ ok: false, errors: problems });
      const markdown = fillPlaceholders(draft.markdown, draft.placeholders);
      const first = whoseTurn(draft.in_order, all);
      const expires = expiryFrom(io.now(), s.expiry_days, expiresInHours);
      return io.send(draft.id, markdown, sha256(markdown), first.map((r) => r.id), expires, who).then((claimed): Promise<Result<Contract>> => {
        if (!claimed) return Promise.resolve({ ok: false, errors: ["This contract has already been sent."] });
        return io.contractById(draft.id).then((sent) => tell(io, s, sent!, first).then(() => ({ ok: true as const, value: sent! })));
      });
    }),
  );

export const resend = (io: LifecycleIo, c: Contract, r: Signer, who: store.Actor) =>
  io.settings().then((s) =>
    io
      .reminded(r, who)
      .then(() => (r.send_email && r.email ? email(io, "reminder", c.id, reminderEmail(s, facts(c), r.email, signingLink(io.baseUrl(), s.secret, r.id))) : undefined))
      .then(() => emit(io, "contract-reminder-sent-to-signer", c.id, r)),
  );

export const viewed = (io: LifecycleIo, c: Contract, r: Signer, who: store.Actor) =>
  io.markViewed(r, who).then((first) => (first ? emit(io, "signer-viewed-the-contract", c.id, r) : undefined));

export const afterSigning = (io: LifecycleIo, c: Contract, signer: Signer, all: readonly Signer[]): Promise<void> =>
  io.settings().then((s) =>
    emit(io, "signer-signed", c.id, signer).then(() => {
      if (signedBy(all)) return io.dispatch("contract.finish", { contract_id: c.id }, `finish-${c.id}`, () => finishContract(io, c.id));
      const next = waiting(whoseTurn(c.in_order, all));
      return io
        .markTurn(next.map((r) => r.id))
        .then(() => tell(io, s, c, next))
        .then(() => (c.owner_email ? email(io, "signed", c.id, signedEmail(s, c.title, c.owner_email, signer.name, unsignedCount(all), dashboardLink(io.baseUrl(), c))) : undefined));
    }),
  );

const sendCopies = (io: LifecycleIo, s: store.Settings, c: Contract, all: readonly Signer[]) =>
  io.all([
    ...all
      .filter((r) => r.email)
      .map((r) => email(io, "completed", c.id, completedEmail(s, c.title, r.email, `${signingLink(io.baseUrl(), s.secret, r.id)}/signed.pdf`, false))),
    ...(ownerNeedsCopy(c, all) ? [email(io, "completed", c.id, completedEmail(s, c.title, c.owner_email, dashboardLink(io.baseUrl(), c), true))] : []),
  ]);

export const finishContract = (io: LifecycleIo, contractId: string): Promise<void> =>
  io.contractById(contractId).then((found) => {
    const c = awaitingPdf(found);
    if (!c) return undefined;
    return io.settingsSignersEvents(contractId).then(([s, all, events]) =>
      io.contractPdf({ contract: c, signers: all, events, settings: s, verifyUrl: `${io.baseUrl()}/verify` }).then((bytes) => {
        const key = io.signedKey(contractId);
        return io
          .putFile(key, bytes)
          .then(() => io.setSigned(contractId, key, sha256(bytes)))
          .then(() => sendCopies(io, s, c, all))
          .then(() => emit(io, "contract-signed", contractId));
      }),
    );
  });

export const declined = (io: LifecycleIo, c: Contract, r: Signer, reason: string): Promise<void> =>
  io.settings().then((s) =>
    emit(io, "signer-declined", c.id, r, { reason_for_decline: reason })
      .then(() => emit(io, "contract-withdrawn", c.id))
      .then(() => (c.owner_email ? email(io, "declined", c.id, declinedEmail(s, c.title, c.owner_email, r.name, reason, dashboardLink(io.baseUrl(), c))) : undefined)),
  );

export const withdraw = (io: LifecycleIo, c: Contract, reason: string, who: store.Actor): Promise<boolean> =>
  io.close(c.id, "withdrawn", reason, who).then((closed) => {
    if (!closed) return false;
    return io.settings().then((s) =>
      io
        .signers(c.id)
        .then((all) => io.all(toldOfWithdrawal(all).map((r) => email(io, "withdrawn", c.id, withdrawnEmail(s, c.title, r.email, c.owner_name || c.owner_email, reason)))))
        .then(() => emit(io, "contract-withdrawn", c.id))
        .then(() => true),
    );
  });

const expire = (io: LifecycleIo, s: store.Settings, c: Contract): Promise<Tally> =>
  io
    .close(c.id, "expired", "", { actor: "system" })
    .then((closed) => (closed && c.owner_email ? email(io, "expired", c.id, expiredEmail(s, c.title, c.owner_email, dashboardLink(io.baseUrl(), c))) : undefined))
    .then(() => ({ expired: 1, reminded: 0 }));

const remind = (io: LifecycleIo, s: store.Settings, c: Contract, now: Date): Promise<Tally> =>
  io.signers(c.id).then((all) => {
    const due = whoseTurn(c.in_order, all).filter((r) => reminderDue(r, now, s.reminder_days));
    return io.all(due.map((r) => resend(io, c, r, { actor: "system" }))).then(() => ({ expired: 0, reminded: due.length }));
  });

export const daily = (io: LifecycleIo, now: Date): Promise<Tally> =>
  io.settings().then((s) =>
    io.openContracts().then((open) => io.all(open.map((c) => (isExpired(c, now) ? expire(io, s, c) : remind(io, s, c, now)))).then(tally)),
  );
