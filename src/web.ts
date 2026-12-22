//purity:shell
import type { Context } from "hono";
import { demoOn } from "./demo.js";
import { clientIp, contractIdFrom } from "./http.js";
import { demoIdentity, identity, isStaff, type Identity } from "./identity.js";
import type { Contract } from "./model.js";
import * as store from "./store.js";
import { layout, type Html, type Nav } from "./views/layout.js";
import { message } from "./views/pages.js";

export const who = (c: Context): Identity => demoIdentity(demoOn, identity((n) => c.req.header(n)), c.req.header("cookie"));

export const actor = (c: Context): store.Actor => {
  const id = who(c);
  return { actor: id.email || id.name || "someone", ip: clientIp(c), userAgent: c.req.header("user-agent") ?? "" };
};

type Status = 200 | 400 | 403 | 404 | 409 | 410 | 502;
export const render = async (c: Context, title: string, body: Html, opts: { nav?: Nav; kind?: "staff" | "signing" | "public"; status?: Status; scripts?: readonly string[] } = {}) => {
  c.header("Cache-Control", "private, no-store");
  return c.html(layout({ s: await store.settings(), id: who(c), title, body, nav: opts.nav, kind: opts.kind, demo: demoOn, scripts: opts.scripts }), opts.status ?? 200);
};

const kindFor = (staff: boolean) => (staff ? "staff" : "public");

export const notFound = (c: Context, what = "page") =>
  render(c, "Not found", message(`No such ${what}`, "It may have been deleted, or the link is wrong.", { href: "/", label: "Back to contracts" }), { status: 404, kind: kindFor(isStaff(who(c))) });

export const contractFor = async (c: Context): Promise<Contract | undefined> => {
  const id = contractIdFrom(c.req.param("id"), isStaff(who(c)));
  if (!id) return undefined;
  return store.contractById(id);
};
