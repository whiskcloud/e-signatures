//purity:shell
import type { Context } from "hono";
import { demoOn } from "./demo.js";
import type { Answer, PageOptions } from "./flows/answer.js";
import { clientIp, contractIdFrom } from "./http.js";
import { demoIdentity, identity, isStaff, type Identity } from "./identity.js";
import type { Contract } from "./model.js";
import * as store from "./store.js";
import { layout, type Html } from "./views/layout.js";

export const who = (c: Context): Identity => demoIdentity(demoOn, identity((n) => c.req.header(n)), c.req.header("cookie"));

export const actor = (c: Context): store.Actor => {
  const id = who(c);
  return { actor: id.email || id.name || "someone", ip: clientIp(c), userAgent: c.req.header("user-agent") ?? "" };
};

export const render = async (c: Context, title: string, body: Html, opts: PageOptions = {}) => {
  c.header("Cache-Control", "private, no-store");
  return c.html(layout({ s: await store.settings(), id: who(c), title, body, nav: opts.nav, kind: opts.kind, demo: demoOn, scripts: opts.scripts }), opts.status ?? 200);
};

export const reply = async (c: Context, a: Answer): Promise<Response> => (a.to ? c.redirect(a.to, a.status) : a.body ? render(c, a.title, a.body, a) : c.json(a.json, a.status));

export const contractFor = async (c: Context): Promise<Contract | undefined> => {
  const id = contractIdFrom(c.req.param("id"), isStaff(who(c)));
  if (!id) return undefined;
  return store.contractById(id);
};
