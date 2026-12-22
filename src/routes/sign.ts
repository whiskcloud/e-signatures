//purity:shell
import type { Context, Hono } from "hono";
import { getFile } from "../files.js";
import { notFound, type Answer } from "../flows/answer.js";
import * as flow from "../flows/sign.js";
import { afterSigning, declined, viewed } from "../flow.js";
import { pdfResponse } from "../http.js";
import * as store from "../store.js";
import { actor, reply, who } from "../web.js";

const io: flow.SignIo = { ...store, viewed, afterSigning, declined };

const opened = (c: Context) => flow.opened(store, c.req.param("token") ?? "");

const onLink = (otherwise: (c: Context) => Answer, act: (c: Context, o: flow.Opened) => Promise<Response>) => async (c: Context) => {
  const o = await opened(c);
  if (!o) return reply(c, otherwise(c));
  return act(c, o);
};

const noLink = (c: Context) => notFound(who(c), "signing link");

const body = (c: Context) => () => c.req.json().catch(() => null);

export const signRoutes = (app: Hono) => {
  app.get(
    "/s/:token",
    onLink(noLink, async (c, o) => reply(c, await flow.showSigning(io, o, { s: await store.settings(), from: actor(c), now: new Date() }))),
  );

  app.get("/s/:token/signed.pdf", async (c) => {
    const o = await opened(c);
    if (!o?.c.signed_key) return reply(c, notFound(who(c), "signed PDF"));
    return pdfResponse(c, await getFile(o.c.signed_key), `${o.c.title} (signed).pdf`, true);
  });

  app.post("/s/:token/sign", onLink(flow.badLink, async (c, o) => reply(c, await flow.sign(io, o, { body: body(c), from: actor(c), now: new Date() }))));
  app.post("/s/:token/decline", onLink(flow.badLink, async (c, o) => reply(c, await flow.decline(io, o, { body: body(c), from: actor(c), now: () => new Date() }))));
};
