// Templates: the agreements a business sends again and again, written in Markdown.
import type { Context, Hono } from "hono";
import { parseContract } from "../contract.js";
import * as store from "../store.js";
import * as page from "../views/pages.js";
import { flash, notFound, render, text, who } from "../web.js";
import { canChange, isStaff } from "../whisk.js";

// templateProblems lists what stops a template being saved.
export const templateProblems = (title: string, markdown: string) => [
  ...(title ? [] : ["Give the template a title."]),
  ...(markdown.trim() ? [] : ["Write the agreement."]),
  ...parseContract(markdown).errors,
];

const readMarkdown = (v: unknown) => (typeof v === "string" ? v.replace(/\r\n?/g, "\n").slice(0, 100_000) : "");

const editor = (c: Context, p: Parameters<typeof page.templateEditor>[0], status: 200 | 400 = 200) =>
  render(c, p.t ? p.t.title : "New template", page.templateEditor(p), { nav: "templates", scripts: ["preview"], status });

export const templateRoutes = (app: Hono) => {
  app.get("/templates", async (c) => {
    if (!isStaff(who(c))) return notFound(c);
    return render(c, "Templates", page.templatesPage(await store.templates(), flash(c)), { nav: "templates" });
  });

  app.get("/templates/new", (c) => {
    if (!isStaff(who(c))) return notFound(c);
    return editor(c, { title: "", markdown: "This agreement is between **{{business_name}}** and **{{client_name}}**.\n\n## 1. The work\n\n{{description}}\n\n## 2. Payment\n\nThe client pays {{amount}} within 20 days of each invoice.\n\nPurchase order number `{\"line_type\": \"text-input\", \"input_type\": \"only_second_signer\", \"input_required\": \"no\"}`\n" });
  });

  app.post("/templates/new", async (c) => {
    const id = who(c);
    if (!isStaff(id)) return notFound(c);
    const b = await c.req.parseBody();
    const title = text(b.title, 200);
    const markdown = readMarkdown(b.markdown);
    const errors = templateProblems(title, markdown);
    if (errors.length) return editor(c, { title, markdown, errors }, 400);
    const tid = await store.saveTemplate(store.newTemplateId(), title, markdown, id.userId ?? "");
    return c.redirect(`/templates/${tid}?ok=saved`, 303);
  });

  app.get("/templates/:id", async (c) => {
    if (!isStaff(who(c))) return notFound(c);
    const t = await store.templateById(c.req.param("id"));
    if (!t) return notFound(c, "template");
    return editor(c, { t, title: t.title, markdown: t.markdown, flash: flash(c) });
  });

  app.post("/templates/:id", async (c) => {
    const id = who(c);
    const t = isStaff(id) ? await store.templateById(c.req.param("id")) : undefined;
    if (!t) return notFound(c, "template");
    const b = await c.req.parseBody();
    const title = text(b.title, 200);
    const markdown = readMarkdown(b.markdown);
    const errors = [...(canChange(id, t.created_by) ? [] : ["Only the person who made this template, or an owner or admin, can change it."]), ...templateProblems(title, markdown)];
    if (errors.length) return editor(c, { t, title, markdown, errors }, 400);
    await store.saveTemplate(t.id, title, markdown, t.created_by);
    return c.redirect(`/templates/${t.id}?ok=saved`, 303);
  });

  app.post("/templates/:id/delete", async (c) => {
    const id = who(c);
    const t = isStaff(id) ? await store.templateById(c.req.param("id")) : undefined;
    if (!t) return notFound(c, "template");
    if (!canChange(id, t.created_by)) return editor(c, { t, title: t.title, markdown: t.markdown, errors: ["Only the person who made this template, or an owner or admin, can delete it."] }, 400);
    await store.deleteTemplate(t.id);
    return c.redirect("/templates?ok=deleted", 303);
  });
};
