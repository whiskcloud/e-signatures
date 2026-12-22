//purity:shell
import type { Context, Hono } from "hono";
import { checkAnswers } from "../contract.js";
import { getFile } from "../files.js";
import { afterSigning, declined, viewed } from "../flow.js";
import { jsonError, pdfResponse, text } from "../http.js";
import { recipientFromToken } from "../links.js";
import { linkState, type Contract, type Signer } from "../model.js";
import { canSignNow, fieldsFor, signedBy, stateFor } from "../rules.js";
import { scriptsFor, sentOrLater, signatureFrom, signatureKind, signerIn, viewOf, waitingOnNames } from "../signing.js";
import * as store from "../store.js";
import * as page from "../views/pages.js";
import { actor, notFound, render } from "../web.js";

type Opened = Readonly<{ c: Contract; me: Signer; all: readonly Signer[]; token: string }>;

const opened = async (ctx: Context): Promise<Opened | undefined> => {
  const token = ctx.req.param("token") ?? "";
  const s = await store.settings();
  const sid = recipientFromToken(s.secret, token);
  const me = sid ? await store.signerById(sid) : undefined;
  const c = sentOrLater(me ? await store.contractById(me.contract_id) : undefined);
  if (!me || !c) return undefined;
  return { c, me, all: await store.signers(c.id), token };
};

const notSignable = (ctx: Context) => jsonError(ctx, 409, "NOT_SIGNABLE", "This contract can't be signed now.", "Reload the page to see why.");
const badLink = (ctx: Context) => jsonError(ctx, 404, "NOT_FOUND", "This signing link isn't valid.", "Open the link from your email again.");

export const signRoutes = (app: Hono) => {
  app.get("/s/:token", async (ctx) => {
    const o = await opened(ctx);
    if (!o) return notFound(ctx, "signing link");
    const { c, me, all, token } = o;
    const s = await store.settings();
    const from = c.owner_name || s.business_name;
    const state = stateFor(c, me, all, new Date());
    const view = viewOf(state, me);
    if (view.closed) return render(ctx, c.title, page.signClosed(view.closed, { title: c.title, from }), { kind: "signing" });
    const signing = canSignNow(state);
    if (signing) await viewed(c, me, { ...actor(ctx), actor: me.email || me.name });
    const waitingOn = waitingOnNames(c, me, all);
    return render(ctx, c.title, page.signPage({ token, business: s.business_name, from, contract: c, signers: all, me, state: view.open, waitingOn, timeZone: s.time_zone }), {
      kind: "signing",
      scripts: scriptsFor(state),
    });
  });

  app.get("/s/:token/signed.pdf", async (ctx) => {
    const o = await opened(ctx);
    if (!o?.c.signed_key) return notFound(ctx, "signed PDF");
    return pdfResponse(ctx, await getFile(o.c.signed_key), `${o.c.title} (signed).pdf`, true);
  });

  app.post("/s/:token/sign", async (ctx) => {
    const o = await opened(ctx);
    if (!o) return badLink(ctx);
    const { c, me, all } = o;
    const signable = canSignNow(stateFor(c, me, all, new Date()));
    if (!signable) return notSignable(ctx);
    const body = ((await ctx.req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    const answers = checkAnswers(fieldsFor(c, me, all.length), (body.values ?? {}) as Record<string, unknown>);
    if (!answers.ok) return jsonError(ctx, 400, "INCOMPLETE", answers.errors.join(" "), "Fill in the highlighted fields.", { problems: answers.errors });
    const signature = signatureFrom(body.signature);
    if (!signature) return jsonError(ctx, 400, "NO_SIGNATURE", "Draw or type your signature.", "Tap to sign again.");
    const after = await store.sign(me, answers.values, signature, signatureKind(body.signature_kind), { ...actor(ctx), actor: me.email || me.name }, signedBy);
    if (!after) return notSignable(ctx);
    await afterSigning(c, signerIn(after, me.id) ?? me, after);
    const redirect = signerIn(after, me.id)?.redirect_url;
    return ctx.json({ ok: true, url: redirect || `/s/${o.token}` });
  });

  app.post("/s/:token/decline", async (ctx) => {
    const o = await opened(ctx);
    if (!o) return badLink(ctx);
    const body = ((await ctx.req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    const reason = text(body.reason, 500);
    const signable = canSignNow(linkState(o.c, o.me, o.all));
    const recorded = signable && (await store.decline(o.me, reason, { ...actor(ctx), actor: o.me.email || o.me.name }));
    if (!recorded) return notSignable(ctx);
    await declined(o.c, o.me, reason);
    return ctx.json({ ok: true, url: `/s/${o.token}` });
  });
};
