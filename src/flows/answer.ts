import { isStaff, type Identity } from "../identity.js";
import type { Html, Nav } from "../views/layout.js";
import { message } from "../views/pages.js";

type Status = 200 | 400 | 403 | 404 | 409 | 410 | 502;
export type PageOptions = { nav?: Nav; kind?: "staff" | "signing" | "public"; status?: Status; scripts?: readonly string[] };
type JsonStatus = 200 | 201 | 400 | 401 | 403 | 404 | 409 | 422 | 429;

export type Answer =
  | { to: string; status?: 302 | 303; body?: never; json?: never }
  | ({ title: string; body: Html; to?: never; json?: never } & PageOptions)
  | { json: object; status?: JsonStatus; to?: never; body?: never };

export const to = (url: string, status: 302 | 303 = 303): Answer => ({ to: url, status });
export const page = (title: string, body: Html, options: PageOptions = {}): Answer => ({ title, body, ...options });
export const json = (body: object, status?: JsonStatus): Answer => ({ json: body, status });
export const jsonRefusal = (status: JsonStatus, code: string, message: string, fix: string, details?: unknown): Answer =>
  json({ error: { code, message, fix, ...(details ? { details } : {}) } }, status);

export const notFound = (id: Identity, what = "page") =>
  page("Not found", message(`No such ${what}`, "It may have been deleted, or the link is wrong.", { href: "/", label: "Back to contracts" }), {
    status: 404,
    kind: isStaff(id) ? "staff" : "public",
  });
