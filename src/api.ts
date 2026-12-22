//purity:shell
import type { Context, Hono } from "hono";
import * as flow from "./flows/api.js";
import { resend, saveContract, sendContract, withdraw } from "./flow.js";
import { clientIp, idParam, jsonError } from "./http.js";
import * as store from "./store.js";
import { reply } from "./web.js";
import { baseUrl } from "./whisk.js";

type Key = store.ApiKey;

const io: flow.ApiIo = { ...store, saveContract, sendContract, resend, withdraw, all: (items) => Promise.all(items), baseUrl, now: () => new Date() };

const keyOf = (c: Context) => c.get("key" as never) as unknown as Key;
const who = (c: Context): store.Actor => flow.keyActor(keyOf(c), clientIp(c), c.req.header("user-agent") ?? "");
const body = (c: Context) => () => c.req.json().catch(() => undefined);
const id = (c: Context) => c.req.param("id");

export const apiRoutes = (app: Hono) => {
  app.use("/api/*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    const k = await flow.authed(store, c.req.header("authorization"), c.req.query("token"));
    if (!k) return reply(c, flow.unauthorized());
    c.set("key" as never, k as never);
    await next();
  });
  const at = (path: string) => [`/api/v1${path}`, `/api${path}`];

  app.on("GET", at("/templates"), async (c) => reply(c, await flow.listTemplates(io)));
  app.on("GET", at("/templates/:id"), async (c) => reply(c, await flow.showTemplate(io, id(c) ?? "")));
  app.on("POST", at("/templates"), async (c) => reply(c, await flow.writeTemplate(io, keyOf(c), body(c))));
  app.on("POST", at("/templates/:id"), async (c) => reply(c, await flow.changeTemplate(io, id(c) ?? "", keyOf(c), body(c))));
  app.on("POST", at("/templates/:id/delete"), async (c) => reply(c, await flow.removeTemplate(io, id(c) ?? "")));

  app.on("GET", at("/contracts"), async (c) => reply(c, await flow.listContracts(io, c.req.query("status"), c.req.query("limit"))));
  app.on("POST", at("/contracts"), async (c) => reply(c, await flow.createContract(io, keyOf(c), body(c), who(c))));
  app.on("GET", at("/contracts/:id"), async (c) => reply(c, await flow.showContract(io, id(c))));
  app.on("POST", at("/contracts/:id/send_draft"), async (c) => reply(c, await flow.sendDraft(io, id(c), body(c), who(c))));
  app.on("POST", at("/contracts/:id/withdraw"), async (c) => reply(c, await flow.withdrawContract(io, id(c), body(c), who(c))));
  app.on("POST", at("/contracts/:id/delete"), async (c) => reply(c, await flow.deleteContract(io, id(c))));
  app.on("POST", at("/contracts/:id/signers/:sid/send_contract"), async (c) => reply(c, await flow.sendToSigner(io, id(c), () => idParam(c, "sid"), who(c))));

  app.all("/api/*", (c) => jsonError(c, 404, "NOT_FOUND", "No such API endpoint.", "See the API section of the README."));
};
