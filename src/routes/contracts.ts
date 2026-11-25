// The sender's side: the list, a new contract from a template, drafts, and following a contract
// once it is out.
import type { Context, Hono } from "hono";
import { demoOn, landing } from "../demo.js";
import { getFile } from "../files.js";
import { resend, saveContract, withdraw } from "../flow.js";
import { signingLink } from "../links.js";
import { readContractInput, TABS, verifyChain, type Contract, type Tab, type Template } from "../model.js";
import { seedOnce } from "../seed.js";
import * as store from "../store.js";
import * as page from "../views/pages.js";
import { actor, contractFor, flash, notFound, pdfResponse, render, text, who } from "../web.js";
import { canChange, isStaff, type Identity } from "../whisk.js";

const ownerOf = (id: Identity) => ({ id: id.userId ?? "", name: id.name || id.email || "", email: id.email ?? "" });

const forbidden = (c: Context) => render(c, "Not allowed", page.message("You can't change this contract", "Only the person who sent it, or an owner or admin, can."), { status: 403 });

type Form = Readonly<Record<string, string | File | (string | File)[]>>;
const many = (v: Form[string] | undefined): readonly string[] => (Array.isArray(v) ? v : v === undefined ? [] : [v]).map((x) => (typeof x === "string" ? x : ""));

// valuesFrom reads the compose form: signer rows, blanks and the rest. Empty signer rows are skipped.
const valuesFrom = (form: Form): page.ComposeValues => {
  const names = many(form.signer_name);
  const emails = many(form.signer_email);
  const companies = many(form.signer_company);
  return {
    title: text(form.title, 200),
    signers: names
      .map((n, i) => ({ name: text(n, 120), email: text(emails[i], 254).toLowerCase(), company_name: text(companies[i], 120) }))
      .filter((s) => s.name || s.email || s.company_name),
    inOrder: many(form.in_order).includes("1"),
    placeholders: Object.fromEntries(Object.entries(form).flatMap(([k, v]) => (k.startsWith("ph:") ? [[k.slice(3), text(many(v)[0], 2000)]] : []))),
    message: text(form.message, 2000),
  };
};

const inputFrom = (v: page.ComposeValues, fallbackTitle: string) =>
  readContractInput(
    {
      title: v.title,
      signers: v.signers.map((s) => ({ ...s, send_email: !!s.email })),
      in_order: v.inOrder,
      placeholders: v.placeholders,
      message: v.message,
    },
    fallbackTitle,
  );

const valuesOfDraft = (c: Contract, signers: readonly { name: string; email: string; company_name: string }[]): page.ComposeValues => ({
  title: c.title,
  signers: signers.map((s) => ({ name: s.name, email: s.email, company_name: s.company_name })),
  inOrder: c.in_order,
  placeholders: Object.fromEntries(Object.entries(c.placeholders).map(([k, f]) => [k, f.text ?? f.markdown ?? ""])),
  message: c.message,
});

export const contractRoutes = (app: Hono) => {
  app.get("/", async (c) => {
    const id = who(c);
    if (!isStaff(id)) return demoOn() ? render(c, "Sign", landing(), { kind: "public" }) : c.redirect("/.whisk/login?return=/");
    await seedOnce();
    const tab = (TABS.find((t) => t.key === c.req.query("tab"))?.key ?? "all") as Tab;
    const q = text(c.req.query("q"), 100);
    const [rows, counts, templates] = await Promise.all([store.listContracts(tab, q), store.statusCounts(), store.templates()]);
    return render(c, "Contracts", page.home(await store.settings(), { rows, tab, q, counts, templates: templates.length, flash: flash(c) }), { nav: "contracts" });
  });

  // ----- New -----

  const composeFor = async (c: Context, t: Pick<Template, "id" | "title" | "markdown">, values: page.ComposeValues, o: { draftId?: string; errors?: readonly string[]; status?: 200 | 400 | 409 } = {}) =>
    render(c, o.draftId ? "Draft" : "New contract", page.compose(await store.settings(), { template: t, values, action: o.draftId ? `/c/${o.draftId}` : `/new?template=${t.id}`, draftId: o.draftId, errors: o.errors, flash: flash(c) }), {
      nav: "contracts",
      scripts: ["preview"],
      status: o.status,
    });

  app.get("/new", async (c) => {
    if (!isStaff(who(c))) return notFound(c);
    const tid = c.req.query("template");
    if (!tid) return render(c, "New contract", page.pickTemplate(await store.templates()), { nav: "contracts" });
    const t = await store.templateById(tid);
    if (!t) return notFound(c, "template");
    const s = await store.settings();
    return composeFor(c, t, { title: t.title, signers: [], inOrder: false, placeholders: { business_name: s.business_name }, message: "" });
  });

  // Saving or sending. Sending checks everything first; a draft saves whatever is there.
  const submit = async (c: Context, t: Pick<Template, "id" | "title" | "markdown">, templateId: string | null, draftId?: string) => {
    const id = who(c);
    const form = (await c.req.parseBody({ all: true })) as Form;
    const values = valuesFrom(form);
    const sending = many(form.do).includes("send");
    const contractId = draftId ?? store.newContractId();
    const result = await saveContract(contractId, { id: templateId, markdown: t.markdown }, inputFrom(values, t.title), { owner: ownerOf(id), source: "dashboard", send: sending, who: actor(c) });
    if (!result.ok) return composeFor(c, t, values, { draftId, errors: result.errors, status: 400 });
    return c.redirect(`/c/${contractId}?ok=${sending ? "sent" : "saved"}`, 303);
  };

  app.post("/new", async (c) => {
    if (!isStaff(who(c))) return notFound(c);
    const t = await store.templateById(c.req.query("template") ?? "");
    if (!t) return notFound(c, "template");
    return submit(c, t, t.id);
  });

  // ----- One contract -----

  app.get("/c/:id", async (c) => {
    const k = await contractFor(c);
    if (!k) return notFound(c, "contract");
    const id = who(c);
    const [s, signers] = await Promise.all([store.settings(), store.signers(k.id)]);
    if (k.status === "draft") return composeFor(c, { id: k.template_id ?? "", title: k.title, markdown: k.markdown }, valuesOfDraft(k, signers), { draftId: k.id });
    const [events, emails, deliveries] = await Promise.all([store.events(k.id), store.emailsFor(k.id), store.deliveriesFor(k.id)]);
    const links = Object.fromEntries(signers.map((r) => [r.id, signingLink(s.secret, r.id)]));
    return render(
      c,
      k.title,
      page.detail(s, { c: k, signers, events, emails, deliveries, chainOk: verifyChain(k.id, events) === -1, canChange: canChange(id, k.owner_id), links, flash: flash(c), demo: demoOn() }),
      { nav: "contracts" },
    );
  });

  app.post("/c/:id", async (c) => {
    const k = await contractFor(c);
    if (!k) return notFound(c, "contract");
    if (!canChange(who(c), k.owner_id)) return forbidden(c);
    if (k.status !== "draft") return c.redirect(`/c/${k.id}`, 303);
    return submit(c, { id: k.template_id ?? "", title: k.title, markdown: k.markdown }, k.template_id, k.id);
  });

  app.post("/c/:id/delete", async (c) => {
    const k = await contractFor(c);
    if (!k) return notFound(c, "contract");
    if (!canChange(who(c), k.owner_id)) return forbidden(c);
    await store.deleteDraft(k.id);
    return c.redirect("/?ok=deleted", 303);
  });

  app.post("/c/:id/withdraw", async (c) => {
    const k = await contractFor(c);
    if (!k) return notFound(c, "contract");
    if (!canChange(who(c), k.owner_id)) return forbidden(c);
    await withdraw(k, "", actor(c));
    return c.redirect(`/c/${k.id}?ok=withdrawn`, 303);
  });

  app.post("/c/:id/remind/:sid", async (c) => {
    const k = await contractFor(c);
    if (!k) return notFound(c, "contract");
    if (!canChange(who(c), k.owner_id)) return forbidden(c);
    const r = await store.signerById(Number(c.req.param("sid")));
    if (r?.contract_id === k.id && k.status === "sent" && (r.status === "sent" || r.status === "viewed")) await resend(k, r, actor(c));
    return c.redirect(`/c/${k.id}?ok=reminded`, 303);
  });

  // Copying a link is recorded, so the trail shows the link was shared by hand.
  app.post("/c/:id/link/:sid", async (c) => {
    const k = await contractFor(c);
    if (!k) return c.json({ error: { code: "NOT_FOUND", message: "No such contract.", fix: "Reload the page." } }, 404);
    const r = await store.signerById(Number(c.req.param("sid")));
    if (r?.contract_id === k.id) await store.linkCopied(r, actor(c));
    return c.json({ ok: true });
  });

  app.get("/c/:id/signed.pdf", async (c) => {
    const k = await contractFor(c);
    if (!k?.signed_key) return notFound(c, "signed PDF");
    return pdfResponse(c, await getFile(k.signed_key), `${k.title} (signed).pdf`, c.req.query("view") !== "1");
  });
};
