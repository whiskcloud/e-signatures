//purity:shell
import { parseContract } from "../contract.js";
import { $, $$, data, el, icon } from "./lib.js";
import { filled, previewHtml } from "./preview-html.js";
import { rowLook } from "./words.js";

const preview = $("#preview");

const show = (title: string, markdown: string) => {
  const html = previewHtml(title, markdown);
  preview?.replaceChildren(...Array.from(new DOMParser().parseFromString(html, "text/html").body.childNodes));
};

const isIndent = (e: KeyboardEvent) => e.key === "Tab" && !e.shiftKey;

const throttled = (fn: () => void) => {
  let queued = false;
  return () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => ((queued = false), fn()));
  };
};

const templateForm = $<HTMLFormElement>("#template-form");
if (templateForm) {
  const title = $<HTMLInputElement>("#title", templateForm)!;
  const md = $<HTMLTextAreaElement>("#markdown", templateForm)!;
  const problems = $("#problems")!;
  const draw = throttled(() => {
    show(title.value, md.value);
    const errors = parseContract(md.value).errors;
    problems.replaceChildren(...(errors.length ? [el("div", { class: "notice error", role: "alert" }, icon("x"), el("ul", {}, ...errors.map((e) => el("li", {}, e))))] : []));
  });
  templateForm.addEventListener("input", draw);
  md.addEventListener("keydown", (e) => {
    const indent = isIndent(e);
    if (!indent) return;
    e.preventDefault();
    md.setRangeText("  ", md.selectionStart, md.selectionEnd, "end");
    draw();
  });
}

const composeForm = $<HTMLFormElement>("#compose-form");
if (composeForm) {
  const { markdown } = data<{ markdown: string }>("compose");
  const title = $<HTMLInputElement>("#title", composeForm)!;
  const list = $("#signers", composeForm)!;
  const draw = throttled(() => {
    const inputs = $$<HTMLInputElement>("[data-ph]", composeForm).map((i) => ({ key: i.dataset.ph!, value: i.value }));
    show(title.value, filled(markdown, inputs));
  });
  composeForm.addEventListener("input", draw);

  const renumber = () =>
    $$<HTMLElement>(".srow", list).forEach((row, i) => {
      const look = rowLook(i);
      row.style.setProperty("--c", look.color);
      row.querySelector(".n")!.replaceChildren(look.number);
    });

  const input = (type: string, name: string, max: number, label: string) => el("input", { type, name, maxlength: max, placeholder: label, "aria-label": label });
  $("#add-signer")!.addEventListener("click", () => {
    const row = el(
      "li",
      { class: "srow" },
      el("span", { class: "n" }),
      el("div", { class: "srow-fields" }, input("text", "signer_name", 120, "Name"), input("email", "signer_email", 254, "Email"), input("text", "signer_company", 120, "Company (optional)")),
      el("button", { class: "btn small ghost remove", type: "button", "aria-label": "Remove" }, icon("trash")),
    );
    list.append(row);
    renumber();
    row.querySelector("input")!.focus();
  });
  list.addEventListener("click", (e) => {
    const b = (e.target as Element).closest(".remove");
    if (!b) return;
    const rows = $$(".srow", list);
    const row = b.closest(".srow")!;
    const spare = rows.length > 1;
    spare ? row.remove() : row.querySelectorAll("input").forEach((i) => (i.value = ""));
    renumber();
  });
}
