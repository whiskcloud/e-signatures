// Verify: anyone can check a PDF against the contracts signed here. The browser works out the
// file's SHA-256 and asks about that; the file itself never leaves the visitor's computer. The
// signed PDF's own link for other systems (contract_pdf_url) is served here too.
import type { Hono } from "hono";
import { getFile } from "../files.js";
import { contractFromPdfToken } from "../links.js";
import { formatWhen } from "../model.js";
import * as store from "../store.js";
import { verifyPage } from "../views/pages.js";
import { jsonError, notFound, pdfResponse, render } from "../web.js";

export const verifyRoutes = (app: Hono) => {
  app.get("/verify", (c) => render(c, "Verify a signed PDF", verifyPage(), { kind: "public", scripts: ["verify"] }));

  app.get("/verify/:sha", async (c) => {
    const sha = (c.req.param("sha") ?? "").toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(sha)) return jsonError(c, 400, "BAD_HASH", "That isn't a SHA-256 hash.", "Send 64 hexadecimal characters.");
    const k = await store.contractBySha(sha);
    if (!k) return c.json({ match: false });
    const s = await store.settings();
    const signers = (await store.signers(k.id)).map((r) => ({ name: r.name, signed: r.signed_at ? formatWhen(r.signed_at, s.time_zone) : null }));
    return c.json({ match: true, title: k.title, status: k.status, completed: k.signed_at ? formatWhen(k.signed_at, s.time_zone) : null, signers, business: s.business_name });
  });

  app.get("/pdf/:token", async (c) => {
    const s = await store.settings();
    const id = contractFromPdfToken(s.secret, (c.req.param("token") ?? "").replace(/\.pdf$/, ""), new Date());
    const k = id ? await store.contractById(id) : undefined;
    if (!k?.signed_key) return notFound(c, "signed PDF");
    return pdfResponse(c, await getFile(k.signed_key), `${k.title} (signed).pdf`, false);
  });
};
