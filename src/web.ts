// Small helpers every route shares: who is asking, rendering inside the layout, reading form
// fields, and the record checks.
import type { Context } from "hono";
import { demoIdentity, demoOn } from "./demo.js";
import type { Contract } from "./model.js";
import * as store from "./store.js";
import { layout, type Html, type Nav } from "./views/layout.js";
import { message } from "./views/pages.js";
import { identity, isStaff, type Identity } from "./whisk.js";

// who is the person making the request: the platform's headers, or the demo's guest.
export const who = (c: Context): Identity => demoIdentity(identity((n) => c.req.header(n)), c.req.header("cookie"));

export const actor = (c: Context): store.Actor => {
  const id = who(c);
  return { actor: id.email || id.name || "someone", ip: clientIp(c), userAgent: c.req.header("user-agent") ?? "" };
};

// The platform's edge puts the visitor's address first in X-Forwarded-For.
export const clientIp = (c: Context) => (c.req.header("x-forwarded-for") ?? "").split(",")[0].trim() || c.req.header("x-real-ip") || "";

type Status = 200 | 400 | 403 | 404 | 409 | 410 | 502;
export const render = async (c: Context, title: string, body: Html, opts: { nav?: Nav; kind?: "staff" | "signing" | "public"; status?: Status; scripts?: readonly string[] } = {}) => {
  c.header("Cache-Control", "private, no-store");
  return c.html(layout({ s: await store.settings(), id: who(c), title, body, nav: opts.nav, kind: opts.kind, demo: demoOn(), scripts: opts.scripts }), opts.status ?? 200);
};

export const notFound = (c: Context, what = "page") =>
  render(c, "Not found", message(`No such ${what}`, "It may have been deleted, or the link is wrong.", { href: "/", label: "Back to contracts" }), { status: 404, kind: isStaff(who(c)) ? "staff" : "public" });

// Messages shown after a redirect, by key, so no text travels in the address.
const flashes: Readonly<Record<string, string>> = {
  saved: "Saved.",
  sent: "Sent.",
  reminded: "Reminder sent.",
  withdrawn: "Withdrawn.",
  deleted: "Deleted.",
  key: "Key revoked.",
  secret: "New webhook secret made.",
};
export const flash = (c: Context) => flashes[c.req.query("ok") ?? ""];

export const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim().slice(0, max) : "");
export const intIn = (v: unknown, lo: number, hi: number, fallback: number) => {
  const n = Number(v);
  return v !== undefined && v !== "" && Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : fallback;
};

// contractFor loads a contract a staff member may see: every team member sees every contract.
export const contractFor = async (c: Context): Promise<Contract | undefined> => {
  const id = c.req.param("id") ?? "";
  if (!isStaff(who(c)) || !/^c[a-z0-9]{12}$/.test(id)) return undefined;
  return store.contractById(id);
};

export const jsonError = (c: Context, status: 400 | 401 | 403 | 404 | 409 | 422 | 429, code: string, message: string, fix: string, details?: unknown) =>
  c.json({ error: { code, message, fix, ...(details ? { details } : {}) } }, status);

export const pdfResponse = (c: Context, bytes: Uint8Array, name: string, download: boolean) => {
  c.header("Cache-Control", "private, no-store");
  c.header("Content-Disposition", `${download ? "attachment" : "inline"}; filename="${name.replace(/[^\w .()-]/g, "_")}"`);
  return c.body(new Uint8Array(bytes), 200, { "content-type": "application/pdf" });
};
