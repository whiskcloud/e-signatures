//purity:shell
import { contractHtml, escapeHtml, fieldPreview, fillPlaceholders, parseContract, type Fill } from "../contract.js";
import { $, $$, data, el, icon, SIGNER_COLORS } from "./lib.js";

const preview = $("#preview");

const show = (title: string, markdown: string) => {
  const html = `<article class="agreement"><h1>${escapeHtml(title)}</h1>${contractHtml(parseContract(markdown), fieldPreview)}</article>`;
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
    show(title.value.trim() || "Untitled", md.value);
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
    const fills: Record<string, Fill> = Object.fromEntries($$<HTMLInputElement>("[data-ph]", composeForm).filter((i) => i.value.trim()).map((i) => [i.dataset.ph!, { text: i.value }]));
    show(title.value.trim() || "Untitled", fillPlaceholders(markdown, fills));
  });
  composeForm.addEventListener("input", draw);

  const renumber = () =>
    $$<HTMLElement>(".srow", list).forEach((row, i) => {
      row.style.setProperty("--c", SIGNER_COLORS[i % SIGNER_COLORS.length]);
      row.querySelector(".n")!.replaceChildren(String(i + 1));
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
