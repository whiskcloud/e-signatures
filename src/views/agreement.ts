// The agreement as a plain HTML page: the title, the words and headings, each field where it sits
// in the text, and the signatures at the end. The signing page, the contract page and the
// previews all draw it from here, so everyone sees the same thing.
import { raw } from "hono/html";
import { belongsTo, contractHtml, escapeHtml, fieldPreview, parseContract, shownValue, type FieldDef } from "../contract.js";
import { formatWhen, type Contract, type Signer } from "../model.js";

type Who = Pick<Signer, "id" | "position" | "name" | "company_name" | "status" | "field_values" | "signature" | "signed_at">;

export type AgreementView = Readonly<{
  contract: Pick<Contract, "title" | "markdown" | "field_defaults">;
  signers: readonly Who[];
  // The signer looking at it, whose fields are inputs. None on the staff side.
  me?: Who;
  timeZone: string;
  // A draft has no answers yet: fields show who fills them in.
  draft?: boolean;
}>;

const e = escapeHtml;
const fid = (f: FieldDef) => `f-${f.id.replace(/[^A-Za-z0-9_-]/g, "_")}`;

const input = (f: FieldDef, value: string) => {
  const common = `id="${fid(f)}" data-field="${e(f.id)}"${f.required ? " required" : ""}`;
  switch (f.type) {
    case "text-area":
      return `<textarea ${common} rows="3" maxlength="5000" placeholder="${e(f.placeholder)}">${e(value)}</textarea>`;
    case "date":
      return `<input type="date" ${common} value="${e(/^\d{4}-\d{2}-\d{2}$/.test(value) ? value : "")}">`;
    case "select-input":
      return `<select ${common}><option value="">${e(f.placeholder || "Choose…")}</option>${f.options.map((o) => `<option${o === value ? " selected" : ""}>${e(o)}</option>`).join("")}</select>`;
    default:
      return `<input type="text" ${common} maxlength="500" value="${e(value)}" placeholder="${e(f.placeholder)}" autocomplete="off">`;
  }
};

const shown = (f: FieldDef, v: string | undefined) =>
  f.type === "checkbox" ? `<span class="box${v === "yes" ? " on" : ""}" aria-label="${v === "yes" ? "Checked" : "Not checked"}"></span>` : e(v ? shownValue(f, v) : "");

// One field, for whoever is looking: the viewer's own part is an input; everyone else's part is
// their answer, or their name until they have answered.
const field = (v: AgreementView) => (f: FieldDef) => {
  if (v.draft) return fieldPreview(f);
  const owners = v.signers.filter((s) => belongsTo(f, s.position, v.signers.length));
  const mineToo = !!v.me && owners.some((s) => s.id === v.me!.id) && v.me.status !== "signed";
  const optional = f.required ? "" : ' <span class="opt">Optional</span>';
  if (f.type === "checkbox") {
    if (mineToo) {
      const on = (v.contract.field_defaults[f.id] ?? "") === "yes";
      return `<label class="fld cb mine"><input type="checkbox" id="${fid(f)}" data-field="${e(f.id)}"${f.required ? " required" : ""}${on ? " checked" : ""}><span>${e(f.label)}${optional}</span></label>`;
    }
    return `<div class="fld cb">${owners.map((s) => shown(f, s.field_values[f.id])).join("")}<span>${e(f.label)}</span>${owners.length > 1 ? `<span class="who">${owners.map((s) => e(s.name)).join(", ")}</span>` : ""}</div>`;
  }
  const others = owners.filter((s) => !(mineToo && s.id === v.me!.id));
  const many = owners.length > 1;
  return `<div class="fld${mineToo ? " mine" : ""}">
  ${mineToo ? `<label class="fld-label" for="${fid(f)}">${e(f.label)}${optional}</label>` : `<div class="fld-label">${e(f.label)}</div>`}
  ${others
    .map((s) => {
      const val = s.field_values[f.id];
      return `<div class="fld-val${val ? "" : " blank"}">${val ? shown(f, val) : ""}${many || !val ? `<span class="who">${e(s.name)}</span>` : ""}</div>`;
    })
    .join("")}
  ${mineToo ? input(f, v.contract.field_defaults[f.id] ?? "") : ""}
</div>`;
};

const signature = (v: AgreementView) => (s: Who) => `<div class="sig${s.status === "signed" ? " done" : ""}${v.me?.id === s.id ? " me" : ""}">
  <div class="sig-img">${s.status === "signed" && s.signature ? `<img src="${e(s.signature)}" alt="Signature of ${e(s.name)}">` : ""}</div>
  <div class="sig-name">${e(s.name)}</div>
  ${s.company_name ? `<div class="sig-meta">${e(s.company_name)}</div>` : ""}
  <div class="sig-meta">${s.status === "signed" && s.signed_at ? `Signed ${e(formatWhen(s.signed_at, v.timeZone))}` : s.status === "declined" ? "Declined" : "Not signed yet"}</div>
</div>`;

// agreement answers the whole page body: title, text with fields, signatures.
export const agreement = (v: AgreementView) => {
  const parsed = parseContract(v.contract.markdown);
  const sigs = v.draft ? "" : `<section class="sigs"><h2>Signatures</h2><div class="sig-grid">${v.signers.map(signature(v)).join("")}</div></section>`;
  return raw(`<article class="agreement"><h1>${e(v.contract.title)}</h1>${contractHtml(parsed, field(v))}${sigs}</article>`);
};
