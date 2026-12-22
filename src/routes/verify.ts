//purity:shell
import type { Hono } from "hono";
import { getFile } from "../files.js";
import { contractFromPdfToken } from "../links.js";
import { isSha256, verifyAnswer } from "../verifyanswer.js";
import * as store from "../store.js";
import { verifyPage } from "../views/pages.js";
import { jsonError, pdfResponse } from "../http.js";
import { notFound } from "../flows/answer.js";
import { render, reply, who } from "../web.js";

export const verifyRoutes = (app: Hono) => {
  app.get("/verify", (c) => render(c, "Verify a signed PDF", verifyPage(), { kind: "public", scripts: ["verify"] }));

  app.get("/verify/:sha", async (c) => {
    const sha = (c.req.param("sha") ?? "").toLowerCase();
    const hash = isSha256(sha);
    if (!hash) return jsonError(c, 400, "BAD_HASH", "That isn't a SHA-256 hash.", "Send 64 hexadecimal characters.");
    const k = await store.contractBySha(sha);
    if (!k) return c.json({ match: false });
    const s = await store.settings();
    return c.json(verifyAnswer(k, s, await store.signers(k.id)));
  });

  app.get("/pdf/:token", async (c) => {
    const s = await store.settings();
    const id = contractFromPdfToken(s.secret, (c.req.param("token") ?? "").replace(/\.pdf$/, ""), new Date());
    const k = id ? await store.contractById(id) : undefined;
    if (!k?.signed_key) return reply(c, notFound(who(c), "signed PDF"));
    return pdfResponse(c, await getFile(k.signed_key), `${k.title} (signed).pdf`, false);
  });
};
