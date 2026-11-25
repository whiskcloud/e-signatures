// Live previews: the template editor shows the agreement as it is typed, and the new contract
// form shows it with the blanks filled in. Both draw with contract.ts, as the server does.
import { contractHtml, escapeHtml, fieldPreview, fillPlaceholders, parseContract, type Fill } from "../contract.js";
import { $, $$, data, el, icon, SIGNER_COLORS } from "./lib.js";

const preview = $("#preview");

// show swaps the preview's contents. The HTML comes from contract.ts, which escapes raw HTML in
// the Markdown and allows only safe links, and DOMParser never runs scripts.
const show = (title: string, markdown: string) => {
  const html = `<article class="agreement"><h1>${escapeHtml(title)}</h1>${contractHtml(parseContract(markdown), fieldPreview)}</article>`;
  preview?.replaceChildren(...Array.from(new DOMParser().parseFromString(html, "text/html").body.childNodes));
};

// Redraw at most once a frame while typing.
const throttled = (fn: () => void) => {
  let queued = false;
  return () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => ((queued = false), fn()));
  };
};

// ----- The template editor -----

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
  // Tab indents in the editor instead of leaving it.
  md.addEventListener("keydown", (e) => {
    if (e.key !== "Tab" || e.shiftKey) return;
    e.preventDefault();
    md.setRangeText("  ", md.selectionStart, md.selectionEnd, "end");
    draw();
  });
}

// ----- A new contract -----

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
      row.querySelector(".n")!.textContent = String(i + 1);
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
    if (rows.length > 1) row.remove();
    else row.querySelectorAll("input").forEach((i) => (i.value = ""));
    renumber();
  });
}
