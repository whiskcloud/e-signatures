//purity:shell
import type { Context, Hono } from "hono";
import { inputFrom, ownerOf, savedAs, tabFrom, valuesFrom, valuesOfDraft, wantsSending, type Form } from "../composeform.js";
import { demoOn } from "../demo.js";
import { getFile } from "../files.js";
import { resend, saveContract, withdraw } from "../flow.js";
import { flash, pdfResponse, text } from "../http.js";
import { canChange, isStaff } from "../identity.js";
import { signingLink } from "../links.js";
import { verifyChain, type Template } from "../model.js";
import { chaseable, isDraft, signerOf } from "../rows.js";
import { seedOnce } from "../seed.js";
import * as store from "../store.js";
import * as page from "../views/pages.js";
import { actor, contractFor, notFound, render, who } from "../web.js";
import { baseUrl } from "../whisk.js";

const forbidden = (c: Context) => render(c, "Not allowed", page.message("You can't change this contract", "Only the person who sent it, or an owner or admin, can."), { status: 403 });

export const contractRoutes = (app: Hono) => {
  app.get("/", async (c) => {
    const id = who(c);
    const staff = isStaff(id);
    if (!staff) return demoOn ? render(c, "Sign", page.landing(), { kind: "public" }) : c.redirect("/.whisk/login?return=/");
    await seedOnce();
    const tab = tabFrom(c.req.query("tab"));
    const q = text(c.req.query("q"), 100);
    const [rows, counts, templates] = await Promise.all([store.listContracts(tab, q), store.statusCounts(), store.templates()]);
    return render(c, "Contracts", page.home(await store.settings(), { rows, tab, q, counts, templates: templates.length, flash: flash(c) }), { nav: "contracts" });
  });

  const composeFor = async (c: Context, t: Pick<Template, "id" | "title" | "markdown">, values: page.ComposeValues, o: { draftId?: string; errors?: readonly string[]; status?: 200 | 400 | 409 } = {}) =>
    render(c, o.draftId ? "Draft" : "New contract", page.compose(await store.settings(), { template: t, values, action: o.draftId ? `/c/${o.draftId}` : `/new?template=${t.id}`, draftId: o.draftId, errors: o.errors, flash: flash(c) }), {
      nav: "contracts",
      scripts: ["preview"],
      status: o.status,
    });

  app.get("/new", async (c) => {
    const staff = isStaff(who(c));
    if (!staff) return notFound(c);
    const tid = c.req.query("template");
    if (!tid) return render(c, "New contract", page.pickTemplate(await store.templates()), { nav: "contracts" });
    const t = await store.templateById(tid);
    if (!t) return notFound(c, "template");
    const s = await store.settings();
    return composeFor(c, t, { title: t.title, signers: [], inOrder: false, placeholders: { business_name: s.business_name }, message: "" });
  });

  const submit = async (c: Context, t: Pick<Template, "id" | "title" | "markdown">, templateId: string | null, draftId?: string) => {
    const id = who(c);
    const form = (await c.req.parseBody({ all: true })) as Form;
    const values = valuesFrom(form);
    const sending = wantsSending(form);
    const contractId = draftId ?? store.newContractId();
    const result = await saveContract(contractId, { id: templateId, markdown: t.markdown }, inputFrom(values, t.title), { owner: ownerOf(id), source: "dashboard", send: sending, who: actor(c) });
    if (!result.ok) return composeFor(c, t, values, { draftId, errors: result.errors, status: 400 });
    return c.redirect(`/c/${contractId}?ok=${savedAs(sending)}`, 303);
  };

  app.post("/new", async (c) => {
    const staff = isStaff(who(c));
    if (!staff) return notFound(c);
    const t = await store.templateById(c.req.query("template") ?? "");
    if (!t) return notFound(c, "template");
    return submit(c, t, t.id);
  });

  app.get("/c/:id", async (c) => {
    const k = await contractFor(c);
    if (!k) return notFound(c, "contract");
    const id = who(c);
    const [s, signers] = await Promise.all([store.settings(), store.signers(k.id)]);
    const draft = isDraft(k);
    if (draft) return composeFor(c, { id: k.template_id ?? "", title: k.title, markdown: k.markdown }, valuesOfDraft(k, signers), { draftId: k.id });
    const [events, emails, deliveries] = await Promise.all([store.events(k.id), store.emailsFor(k.id), store.deliveriesFor(k.id)]);
    const links = Object.fromEntries(signers.map((r) => [r.id, signingLink(baseUrl(), s.secret, r.id)]));
    return render(
      c,
      k.title,
      page.detail(s, { c: k, signers, events, emails, deliveries, chainOk: verifyChain(k.id, events) === -1, canChange: canChange(id, k.owner_id), links, flash: flash(c), demo: demoOn }),
      { nav: "contracts" },
    );
  });

  app.post("/c/:id", async (c) => {
    const k = await contractFor(c);
    if (!k) return notFound(c, "contract");
    const allowed = canChange(who(c), k.owner_id);
    if (!allowed) return forbidden(c);
    const draft = isDraft(k);
    if (!draft) return c.redirect(`/c/${k.id}`, 303);
    return submit(c, { id: k.template_id ?? "", title: k.title, markdown: k.markdown }, k.template_id, k.id);
  });

  app.post("/c/:id/delete", async (c) => {
    const k = await contractFor(c);
    if (!k) return notFound(c, "contract");
    const allowed = canChange(who(c), k.owner_id);
    if (!allowed) return forbidden(c);
    await store.deleteDraft(k.id);
    return c.redirect("/?ok=deleted", 303);
  });

  app.post("/c/:id/withdraw", async (c) => {
    const k = await contractFor(c);
    if (!k) return notFound(c, "contract");
    const allowed = canChange(who(c), k.owner_id);
    if (!allowed) return forbidden(c);
    await withdraw(k, "", actor(c));
    return c.redirect(`/c/${k.id}?ok=withdrawn`, 303);
  });

  app.post("/c/:id/remind/:sid", async (c) => {
    const k = await contractFor(c);
    if (!k) return notFound(c, "contract");
    const allowed = canChange(who(c), k.owner_id);
    if (!allowed) return forbidden(c);
    const due = chaseable(k, await store.signerById(Number(c.req.param("sid"))));
    if (due) await resend(k, due, actor(c));
    return c.redirect(`/c/${k.id}?ok=reminded`, 303);
  });

  app.post("/c/:id/link/:sid", async (c) => {
    const k = await contractFor(c);
    if (!k) return c.json({ error: { code: "NOT_FOUND", message: "No such contract.", fix: "Reload the page." } }, 404);
    const r = signerOf(k, await store.signerById(Number(c.req.param("sid"))));
    if (r) await store.linkCopied(r, actor(c));
    return c.json({ ok: true });
  });

  app.get("/c/:id/signed.pdf", async (c) => {
    const k = await contractFor(c);
    if (!k?.signed_key) return notFound(c, "signed PDF");
    return pdfResponse(c, await getFile(k.signed_key), `${k.title} (signed).pdf`, c.req.query("view") !== "1");
  });
};
