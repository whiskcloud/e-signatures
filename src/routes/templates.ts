//purity:shell
import type { Context, Hono } from "hono";
import { templateProblems } from "../contract.js";
import { flash, text } from "../http.js";
import { canChange, isStaff } from "../identity.js";
import * as store from "../store.js";
import { BLANK_TEMPLATE, changeProblems, readMarkdown } from "../templateform.js";
import * as page from "../views/pages.js";
import { notFound, render, who } from "../web.js";

const editor = (c: Context, p: Parameters<typeof page.templateEditor>[0], status: 200 | 400 = 200) =>
  render(c, p.t ? p.t.title : "New template", page.templateEditor(p), { nav: "templates", scripts: ["preview"], status });

export const templateRoutes = (app: Hono) => {
  app.get("/templates", async (c) => {
    const staff = isStaff(who(c));
    if (!staff) return notFound(c);
    return render(c, "Templates", page.templatesPage(await store.templates(), flash(c)), { nav: "templates" });
  });

  app.get("/templates/new", (c) => {
    const staff = isStaff(who(c));
    if (!staff) return notFound(c);
    return editor(c, { title: "", markdown: BLANK_TEMPLATE });
  });

  app.post("/templates/new", async (c) => {
    const id = who(c);
    const staff = isStaff(id);
    if (!staff) return notFound(c);
    const b = await c.req.parseBody();
    const title = text(b.title, 200);
    const markdown = readMarkdown(b.markdown);
    const errors = templateProblems(title, markdown);
    if (errors.length) return editor(c, { title, markdown, errors }, 400);
    const tid = await store.saveTemplate(store.newTemplateId(), title, markdown, id.userId ?? "");
    return c.redirect(`/templates/${tid}?ok=saved`, 303);
  });

  app.get("/templates/:id", async (c) => {
    const staff = isStaff(who(c));
    if (!staff) return notFound(c);
    const t = await store.templateById(c.req.param("id"));
    if (!t) return notFound(c, "template");
    return editor(c, { t, title: t.title, markdown: t.markdown, flash: flash(c) });
  });

  app.post("/templates/:id", async (c) => {
    const id = who(c);
    const staff = isStaff(id);
    const t = staff ? await store.templateById(c.req.param("id")) : undefined;
    if (!t) return notFound(c, "template");
    const b = await c.req.parseBody();
    const title = text(b.title, 200);
    const markdown = readMarkdown(b.markdown);
    const errors = changeProblems(id, t, title, markdown);
    if (errors.length) return editor(c, { t, title, markdown, errors }, 400);
    await store.saveTemplate(t.id, title, markdown, t.created_by);
    return c.redirect(`/templates/${t.id}?ok=saved`, 303);
  });

  app.post("/templates/:id/delete", async (c) => {
    const id = who(c);
    const staff = isStaff(id);
    const t = staff ? await store.templateById(c.req.param("id")) : undefined;
    if (!t) return notFound(c, "template");
    const allowed = canChange(id, t.created_by);
    if (!allowed) return editor(c, { t, title: t.title, markdown: t.markdown, errors: ["Only the person who made this template, or an owner or admin, can delete it."] }, 400);
    await store.deleteTemplate(t.id);
    return c.redirect("/templates?ok=deleted", 303);
  });
};
