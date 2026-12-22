import type { Context } from "hono";

export const clientIp = (c: Context) => (c.req.header("x-forwarded-for") ?? "").split(",")[0].trim() || c.req.header("x-real-ip") || "";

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

export const rowId = (v: unknown) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 && n < 2 ** 31 ? n : 0;
};
export const idParam = (c: Context, name = "id") => rowId(c.req.param(name));

export const contractIdFrom = (raw: string | undefined, staff: boolean) => (staff && /^c[a-z0-9]{12}$/.test(raw ?? "") ? raw : undefined);

export const jsonError = (c: Context, status: 400 | 401 | 403 | 404 | 409 | 422 | 429, code: string, message: string, fix: string, details?: unknown) =>
  c.json({ error: { code, message, fix, ...(details ? { details } : {}) } }, status);

export const pdfResponse = (c: Context, bytes: Uint8Array, name: string, download: boolean) => {
  c.header("Cache-Control", "private, no-store");
  c.header("Content-Disposition", `${download ? "attachment" : "inline"}; filename="${name.replace(/[^\w .()-]/g, "_")}"`);
  return c.body(new Uint8Array(bytes), 200, { "content-type": "application/pdf" });
};

export const assetFrom = (file: string) => {
  const font = file.endsWith(".woff2");
  return {
    dir: font ? "fonts" : "public",
    cache: font ? "public, max-age=31536000, immutable" : "public, max-age=3600",
    type: ({ js: "text/javascript; charset=utf-8", woff2: "font/woff2" } as Readonly<Record<string, string>>)[file.split(".").at(-1)!] ?? "application/octet-stream",
  };
};

export const reference = (requestId: string) => requestId.replace(/[^A-Za-z0-9_-]/g, "") || "none";

export const wantsJson = (path: string, accept: string | undefined, method: string) => path.startsWith("/api/") || !!accept?.includes("application/json") || method !== "GET";

export const internalError = (ref: string) => ({ error: { code: "INTERNAL", message: "Something went wrong.", fix: `Try again. If it keeps happening, quote ${ref}.` } });

export const errorPage = (ref: string) =>
  `<!doctype html><title>Something went wrong</title><body style="font-family:system-ui;max-width:36rem;margin:4rem auto;padding:0 1rem"><h1>Something went wrong</h1><p>Try again in a moment. If it keeps happening, quote this reference: ${ref}.</p><p><a href="/">Back to contracts</a></p></body>`;
