// The signer's side: public pages reached only with a signed link (links.ts). The signer is not
// a Whisk user; the link is their proof of receiving the request.
import type { Context, Hono } from "hono";
import { checkAnswers } from "../contract.js";
import { getFile } from "../files.js";
import { afterSigning, declined, fieldsFor, signedBy, viewed } from "../flow.js";
import { recipientFromToken } from "../links.js";
import { isExpired, isSignatureImage, linkState, whoseTurn, type Contract, type Signer } from "../model.js";
import * as store from "../store.js";
import * as page from "../views/pages.js";
import { actor, jsonError, notFound, pdfResponse, render, text } from "../web.js";

type Opened = Readonly<{ c: Contract; me: Signer; all: readonly Signer[]; token: string }>;

// opened finds the contract and signer a link names, or nothing if the link is not genuine.
const opened = async (ctx: Context): Promise<Opened | undefined> => {
  const token = ctx.req.param("token") ?? "";
  const s = await store.settings();
  const sid = recipientFromToken(s.secret, token);
  const me = sid ? await store.signerById(sid) : undefined;
  const c = me ? await store.contractById(me.contract_id) : undefined;
  if (!me || !c || c.status === "draft") return undefined;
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
    const state = isExpired(c, new Date()) ? "expired" : linkState(c, me, all);
    if (state === "expired" || state === "withdrawn" || state === "declined")
      return render(ctx, c.title, page.signClosed(state === "declined" && me.status === "declined" ? "youDeclined" : state, { title: c.title, from }), { kind: "signing" });
    if (state === "sign") await viewed(c, me, { ...actor(ctx), actor: me.email || me.name });
    const waitingOn = whoseTurn(c.in_order, all)
      .filter((r) => r.id !== me.id)
      .map((r) => r.name)
      .join(", ");
    return render(ctx, c.title, page.signPage({ token, business: s.business_name, from, contract: c, signers: all, me, state, waitingOn, timeZone: s.time_zone }), {
      kind: "signing",
      scripts: state === "sign" ? ["sign"] : [],
    });
  });

  app.get("/s/:token/signed.pdf", async (ctx) => {
    const o = await opened(ctx);
    if (!o?.c.signed_key) return notFound(ctx, "signed PDF");
    return pdfResponse(ctx, await getFile(o.c.signed_key), `${o.c.title} (signed).pdf`, true);
  });

  // Signing: the signer's answers and their drawn or typed signature, as JSON. Tapping Sign is
  // the signer's agreement to sign electronically.
  app.post("/s/:token/sign", async (ctx) => {
    const o = await opened(ctx);
    if (!o) return badLink(ctx);
    const { c, me, all } = o;
    if (isExpired(c, new Date()) || linkState(c, me, all) !== "sign") return notSignable(ctx);
    const body = ((await ctx.req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    const answers = checkAnswers(fieldsFor(c, me, all.length), (body.values ?? {}) as Record<string, unknown>);
    if (!answers.ok) return jsonError(ctx, 400, "INCOMPLETE", answers.errors.join(" "), "Fill in the highlighted fields.", { problems: answers.errors });
    if (!isSignatureImage(body.signature)) return jsonError(ctx, 400, "NO_SIGNATURE", "Draw or type your signature.", "Tap to sign again.");
    const kind = body.signature_kind === "typed" ? "typed" : "drawn";
    const after = await store.sign(me, answers.values, body.signature, kind, { ...actor(ctx), actor: me.email || me.name }, signedBy);
    if (!after) return notSignable(ctx);
    await afterSigning(c, after.find((r) => r.id === me.id) ?? me, after);
    const redirect = after.find((r) => r.id === me.id)?.redirect_url;
    return ctx.json({ ok: true, url: redirect || `/s/${o.token}` });
  });

  app.post("/s/:token/decline", async (ctx) => {
    const o = await opened(ctx);
    if (!o) return badLink(ctx);
    const body = ((await ctx.req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    const reason = text(body.reason, 500);
    if (linkState(o.c, o.me, o.all) !== "sign" || !(await store.decline(o.me, reason, { ...actor(ctx), actor: o.me.email || o.me.name }))) return notSignable(ctx);
    await declined(o.c, o.me, reason);
    return ctx.json({ ok: true, url: `/s/${o.token}` });
  });
};
