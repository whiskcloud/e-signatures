//purity:shell
import type { Context, Hono } from "hono";
import { demoOn } from "../demo.js";
import { getFile } from "../files.js";
import { notFound, type Answer } from "../flows/answer.js";
import * as flow from "../flows/contracts.js";
import { resend, saveContract, withdraw } from "../flow.js";
import { flash, idParam, pdfResponse } from "../http.js";
import type { Contract } from "../model.js";
import { seedOnce } from "../seed.js";
import * as store from "../store.js";
import { actor, contractFor, reply, who } from "../web.js";
import { baseUrl } from "../whisk.js";

const io: flow.ContractsIo = {
  ...store,
  demo: demoOn,
  seedOnce,
  homeLists: (tab, q) => Promise.all([store.listContracts(tab, q), store.statusCounts(), store.templates()]),
  settingsAndSigners: (id) => Promise.all([store.settings(), store.signers(id)]),
  history: (id) => Promise.all([store.events(id), store.emailsFor(id), store.deliveriesFor(id)]),
  saveContract,
  resend,
  withdraw,
  baseUrl,
};

const submitted = (c: Context) => ({ id: who(c), form: () => c.req.parseBody({ all: true }), from: actor(c), flash: flash(c) });

const onContract = (act: (c: Context, k: Contract) => Promise<Response>) => async (c: Context) => {
  const k = await contractFor(c);
  if (!k) return reply(c, notFound(who(c), "contract"));
  return act(c, k);
};

const onOwned = (act: (c: Context, k: Contract) => Promise<Answer>) =>
  onContract(async (c, k) => {
    const refused = flow.ownerRefusal(who(c), k);
    if (refused) return reply(c, refused);
    return reply(c, await act(c, k));
  });

export const contractRoutes = (app: Hono) => {
  app.get("/", async (c) => reply(c, await flow.homeAnswer(io, who(c), { query: (name) => c.req.query(name), flash: flash(c) })));
  app.get("/new", async (c) => reply(c, await flow.newContract(io, who(c), { templateId: c.req.query("template"), flash: flash(c) })));
  app.post("/new", async (c) => reply(c, await flow.createContract(io, c.req.query("template") ?? "", submitted(c))));
  app.get("/c/:id", onContract(async (c, k) => reply(c, await flow.showContract(io, k, { id: who(c), flash: flash(c) }))));
  app.post("/c/:id", onOwned((c, k) => flow.saveOwnDraft(io, k, submitted(c))));
  app.post("/c/:id/delete", onOwned((_, k) => flow.deleteOwnDraft(io, k)));
  app.post("/c/:id/withdraw", onOwned((c, k) => flow.withdrawOwn(io, k, actor(c))));
  app.post("/c/:id/remind/:sid", onOwned((c, k) => flow.remindSigner(io, k, idParam(c, "sid"), actor(c))));
  app.post("/c/:id/link/:sid", async (c) => reply(c, await flow.copyLink(io, await contractFor(c), () => idParam(c, "sid"), actor(c))));

  app.get("/c/:id/signed.pdf", async (c) => {
    const k = await contractFor(c);
    if (!k?.signed_key) return reply(c, notFound(who(c), "signed PDF"));
    return pdfResponse(c, await getFile(k.signed_key), `${k.title} (signed).pdf`, c.req.query("view") !== "1");
  });
};
