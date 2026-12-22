import { templateProblems } from "../contract.js";
import { text } from "../http.js";
import { canChange, isStaff, type Identity } from "../identity.js";
import type { Template } from "../model.js";
import type * as store from "../store.js";
import { changeProblems, readMarkdown } from "../templateform.js";
import { templateEditor, templatesPage } from "../views/pages.js";
import { notFound, page, to, type Answer } from "./answer.js";

export type TemplatesIo = Pick<typeof store, "deleteTemplate" | "newTemplateId" | "saveTemplate" | "templateById" | "templates">;

type Form = () => Promise<Record<string, unknown>>;

const editor = (p: Parameters<typeof templateEditor>[0], status: 200 | 400 = 200) =>
  page(p.t ? p.t.title : "New template", templateEditor(p), { nav: "templates", scripts: ["preview"], status });

export const listTemplates = (io: TemplatesIo, id: Identity, flash: string | undefined): Promise<Answer> => {
  if (!isStaff(id)) return Promise.resolve(notFound(id));
  return io.templates().then((list) => page("Templates", templatesPage(list, flash), { nav: "templates" }));
};

export const blankTemplate = (id: Identity, markdown: string): Answer => (isStaff(id) ? editor({ title: "", markdown }) : notFound(id));

export const addTemplate = (io: TemplatesIo, id: Identity, form: Form): Promise<Answer> => {
  if (!isStaff(id)) return Promise.resolve(notFound(id));
  return form().then((b) => {
    const title = text(b.title, 200);
    const markdown = readMarkdown(b.markdown);
    const errors = templateProblems(title, markdown);
    if (errors.length) return editor({ title, markdown, errors }, 400);
    return io.saveTemplate(io.newTemplateId(), title, markdown, id.userId ?? "").then((tid) => to(`/templates/${tid}?ok=saved`));
  });
};

export const showTemplate = (io: TemplatesIo, id: Identity, templateId: string, flash: string | undefined): Promise<Answer> => {
  if (!isStaff(id)) return Promise.resolve(notFound(id));
  return io.templateById(templateId).then((t) => (t ? editor({ t, title: t.title, markdown: t.markdown, flash }) : notFound(id, "template")));
};

const onStaffTemplate = (io: TemplatesIo, id: Identity, templateId: string, act: (t: Template) => Promise<Answer>): Promise<Answer> =>
  (isStaff(id) ? io.templateById(templateId) : Promise.resolve(undefined)).then((t) => (t ? act(t) : notFound(id, "template")));

export const changeTemplate = (io: TemplatesIo, id: Identity, templateId: string, form: Form) =>
  onStaffTemplate(io, id, templateId, (t) =>
    form().then((b) => {
      const title = text(b.title, 200);
      const markdown = readMarkdown(b.markdown);
      const errors = changeProblems(id, t, title, markdown);
      if (errors.length) return editor({ t, title, markdown, errors }, 400);
      return io.saveTemplate(t.id, title, markdown, t.created_by).then(() => to(`/templates/${t.id}?ok=saved`));
    }),
  );

export const removeTemplate = (io: TemplatesIo, id: Identity, templateId: string) =>
  onStaffTemplate(io, id, templateId, (t) => {
    if (!canChange(id, t.created_by))
      return Promise.resolve(editor({ t, title: t.title, markdown: t.markdown, errors: ["Only the person who made this template, or an owner or admin, can delete it."] }, 400));
    return io.deleteTemplate(t.id).then(() => to("/templates?ok=deleted"));
  });
