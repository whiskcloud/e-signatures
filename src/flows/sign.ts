import { checkAnswers } from "../contract.js";
import { text } from "../http.js";
import { recipientFromToken } from "../links.js";
import { linkState, type Contract, type Signer } from "../model.js";
import { canSignNow, fieldsFor, signedBy } from "../rules.js";
import { scriptsFor, sentOrLater, signatureFrom, signatureKind, signerIn, viewOf, waitingOnNames } from "../signing.js";
import type * as store from "../store.js";
import { signClosed, signPage } from "../views/pages.js";
import { json, jsonRefusal, page, type Answer } from "./answer.js";

export type Opened = Readonly<{ c: Contract; me: Signer; all: readonly Signer[]; token: string }>;

export type OpenIo = Pick<typeof store, "settings" | "signerById" | "contractById" | "signers">;

export type SignIo = Pick<typeof store, "sign" | "decline"> & {
  viewed: (c: Contract, r: Signer, who: store.Actor) => Promise<unknown>;
  afterSigning: (c: Contract, signer: Signer, all: readonly Signer[]) => Promise<unknown>;
  declined: (c: Contract, r: Signer, reason: string) => Promise<unknown>;
};

export const opened = (io: OpenIo, token: string): Promise<Opened | undefined> =>
  io.settings().then((s) => {
    const sid = recipientFromToken(s.secret, token);
    return (sid ? io.signerById(sid) : Promise.resolve(undefined)).then((me) =>
      (me ? io.contractById(me.contract_id) : Promise.resolve(undefined)).then((found) => {
        const c = sentOrLater(found);
        if (!me || !c) return undefined;
        return io.signers(c.id).then((all) => ({ c, me, all, token }));
      }),
    );
  });

export const signingActor = (me: Signer, from: store.Actor): store.Actor => ({ ...from, actor: me.email || me.name });

export const showSigning = (io: SignIo, o: Opened, p: { s: store.Settings; from: store.Actor; now: Date }): Promise<Answer> => {
  const { c, me, all, token } = o;
  const from = c.owner_name || p.s.business_name;
  const state = linkState(c, me, all, p.now);
  const view = viewOf(state, me);
  if (view.closed) return Promise.resolve(page(c.title, signClosed(view.closed, { title: c.title, from }), { kind: "signing" }));
  const seen = canSignNow(state) ? io.viewed(c, me, signingActor(me, p.from)) : Promise.resolve();
  return seen.then(() => {
    const waitingOn = waitingOnNames(c, me, all);
    return page(c.title, signPage({ token, business: p.s.business_name, from, contract: c, signers: all, me, state: view.open, waitingOn, timeZone: p.s.time_zone }), {
      kind: "signing",
      scripts: scriptsFor(state),
    });
  });
};

export const notSignable = () => jsonRefusal(409, "NOT_SIGNABLE", "This contract can't be signed now.", "Reload the page to see why.");
export const badLink = () => jsonRefusal(404, "NOT_FOUND", "This signing link isn't valid.", "Open the link from your email again.");

type Body = () => Promise<unknown>;

export const sign = (io: SignIo, o: Opened, p: { body: Body; from: store.Actor; now: Date }): Promise<Answer> => {
  const { c, me, all, token } = o;
  if (!canSignNow(linkState(c, me, all, p.now))) return Promise.resolve(notSignable());
  return p.body().then((sent) => {
    const body = (sent ?? {}) as Record<string, unknown>;
    const answers = checkAnswers(fieldsFor(c, me, all.length), (body.values ?? {}) as Record<string, unknown>);
    if (!answers.ok) return jsonRefusal(400, "INCOMPLETE", answers.errors.join(" "), "Fill in the highlighted fields.", { problems: answers.errors });
    const signature = signatureFrom(body.signature);
    if (!signature) return jsonRefusal(400, "NO_SIGNATURE", "Draw or type your signature.", "Tap to sign again.");
    return io.sign(me, answers.values, signature, signatureKind(body.signature_kind), signingActor(me, p.from), signedBy).then((after) => {
      if (!after) return notSignable();
      return io.afterSigning(c, signerIn(after, me.id) ?? me, after).then(() => json({ ok: true, url: signerIn(after, me.id)?.redirect_url || `/s/${token}` }));
    });
  });
};

export const decline = (io: SignIo, o: Opened, p: { body: Body; from: store.Actor; now: () => Date }): Promise<Answer> =>
  p.body().then((sent) => {
    const reason = text(((sent ?? {}) as Record<string, unknown>).reason, 500);
    const signable = canSignNow(linkState(o.c, o.me, o.all, p.now()));
    return (signable ? io.decline(o.me, reason, signingActor(o.me, p.from)) : Promise.resolve(false)).then((recorded) => {
      if (!recorded) return notSignable();
      return io.declined(o.c, o.me, reason).then(() => json({ ok: true, url: `/s/${o.token}` }));
    });
  });
