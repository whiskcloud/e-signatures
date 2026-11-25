// A contract is Markdown. Placeholders in double braces ({{client_name}}) are filled in when it is
// sent, and a line ending in a JSON config in backticks is a field a signer fills in:
//
//   Start date `{"line_type": "date", "input_type": "only_second_signer", "signer_field_id": "start"}`
//
// The syntax is eSignatures.com's, so their templates work here unchanged. Everything in this
// file is pure and runs in the browser too, so the editor's preview and the signing page show
// exactly what the server stores and signs.
import { Marked, type Tokens } from "marked";

export const LINE_TYPES = ["text-input", "text-area", "date", "select-input", "checkbox"] as const;
export const INPUT_TYPES = ["only_first_signer", "only_second_signer", "only_last_signer", "every_signer"] as const;
export type LineType = (typeof LINE_TYPES)[number];
export type InputType = (typeof INPUT_TYPES)[number];

export type FieldDef = Readonly<{
  id: string;
  label: string;
  type: LineType;
  who: InputType;
  required: boolean;
  placeholder: string;
  options: readonly string[];
  defaultValue: string;
}>;

export type Part = Readonly<{ kind: "md"; text: string }> | Readonly<{ kind: "field"; field: FieldDef }>;
export type Parsed = Readonly<{ parts: readonly Part[]; fields: readonly FieldDef[]; errors: readonly string[] }>;

const CONFIG = /\s*`(\{[^`]*\})`\s*$/;
const plain = (s: string) => s.replace(/[*_#>`]/g, "").replace(/\s+/g, " ").trim();
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
const yes = (v: unknown) => v === true || v === "yes" || v === "true" || v === 1 || v === "1";

type Line = Readonly<{ text: string } | { field: FieldDef } | { error: string }>;

// readLine turns one line into text, a field, or a problem in words.
const readLine = (line: string, n: number): Line => {
  const m = CONFIG.exec(line);
  if (!m) return { text: line };
  const before = line.slice(0, m.index);
  let cfg: Record<string, unknown>;
  try {
    cfg = JSON.parse(m[1]) as Record<string, unknown>;
  } catch {
    return { error: `Line ${n}: the settings in backticks aren't valid JSON.` };
  }
  // Settings without a line_type (alignment, header numbering) only style the line; the text stays.
  if (cfg.line_type === undefined) return { text: before };
  const type = LINE_TYPES.find((t) => t === cfg.line_type);
  if (!type) return { error: `Line ${n}: line_type must be one of ${LINE_TYPES.join(", ")}.` };
  const who = INPUT_TYPES.find((t) => t === (cfg.input_type ?? "only_first_signer"));
  if (!who) return { error: `Line ${n}: input_type must be one of ${INPUT_TYPES.join(", ")}.` };
  const label = plain(before);
  const id = typeof cfg.signer_field_id === "string" && cfg.signer_field_id.trim() ? cfg.signer_field_id.trim().slice(0, 60) : slug(label) || `field-${n}`;
  const options = typeof cfg.select_values === "string" ? cfg.select_values.split("\n").map((o) => o.trim()).filter(Boolean) : [];
  if (type === "select-input" && options.length === 0) return { error: `Line ${n}: a select-input needs select_values, one option per line.` };
  return {
    field: {
      id,
      label: label || id,
      type,
      who,
      required: cfg.input_required === undefined ? type !== "checkbox" : yes(cfg.input_required),
      placeholder: typeof cfg.placeholder_text === "string" ? cfg.placeholder_text.slice(0, 80) : "",
      options,
      defaultValue: cfg.default_value === undefined ? "" : String(cfg.default_value),
    },
  };
};

// parseContract splits Markdown into text and fields, and lists anything wrong with it.
export const parseContract = (markdown: string): Parsed => {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n").map(readLine);
  const parts = lines.reduce<Part[]>((acc, l) => {
    if ("field" in l) return [...acc, { kind: "field", field: l.field }];
    if (!("text" in l)) return acc;
    const last = acc.at(-1);
    return last?.kind === "md" ? [...acc.slice(0, -1), { kind: "md", text: `${last.text}\n${l.text}` }] : [...acc, { kind: "md", text: l.text }];
  }, []);
  const fields = parts.flatMap((p) => (p.kind === "field" ? [p.field] : []));
  const dupes = [...new Set(fields.filter((f, i) => fields.findIndex((o) => o.id === f.id) !== i).map((f) => f.id))];
  return {
    parts,
    fields,
    errors: [...lines.flatMap((l) => ("error" in l ? [l.error] : [])), ...dupes.map((id) => `Two fields share the id "${id}". Give each a signer_field_id of its own.`)],
  };
};

// ----- Placeholders -----

const PLACEHOLDER = /\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}/g;

export const placeholderKeys = (markdown: string): readonly string[] => [...new Set([...markdown.matchAll(PLACEHOLDER)].map((m) => m[1]))];

// A placeholder is replaced with plain text (shown exactly as typed) or with Markdown.
export type Fill = Readonly<{ text?: string; markdown?: string }>;
const escapeMd = (s: string) => s.replace(/\r?\n/g, " ").replace(/([\\`*_[\]<>|#{}])/g, "\\$1");
const fillValue = (f: Fill | undefined) => (f?.markdown !== undefined ? f.markdown : f?.text !== undefined ? escapeMd(f.text) : undefined);

// fillPlaceholders replaces every placeholder that has a value. Ones without stay as they are.
export const fillPlaceholders = (markdown: string, values: Readonly<Record<string, Fill>>) =>
  markdown.replace(PLACEHOLDER, (whole, key: string) => fillValue(values[key]) ?? whole);

export const missingPlaceholders = (markdown: string, values: Readonly<Record<string, Fill>>) =>
  placeholderKeys(markdown).filter((k) => !(fillValue(values[k]) ?? "").trim());

// ----- Who fills in what -----

export const belongsTo = (f: FieldDef, position: number, signerCount: number) =>
  f.who === "every_signer" || (f.who === "only_first_signer" && position === 1) || (f.who === "only_second_signer" && position === 2) || (f.who === "only_last_signer" && position === signerCount);

export const signersNeeded = (fields: readonly FieldDef[]) => (fields.some((f) => f.who === "only_second_signer") ? 2 : 1);

export const WHO_LABEL: Readonly<Record<InputType, string>> = {
  only_first_signer: "First signer",
  only_second_signer: "Second signer",
  only_last_signer: "Last signer",
  every_signer: "Every signer",
};

// ----- Answers -----

export type Answers = Readonly<Record<string, string>>;
export type Checked = Readonly<{ ok: true; values: Answers }> | Readonly<{ ok: false; errors: readonly string[] }>;

const isDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);
const clean = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim().slice(0, max) : typeof v === "number" ? String(v) : "");

const answer = (f: FieldDef, raw: unknown): Readonly<{ value: string; error?: string }> => {
  const name = f.label || "this field";
  switch (f.type) {
    case "checkbox": {
      const v = yes(raw) || raw === "on" ? "yes" : "";
      return v || !f.required ? { value: v } : { value: "", error: `Check "${name}".` };
    }
    case "date": {
      const v = clean(raw, 10);
      if (!v) return f.required ? { value: "", error: `Pick a date for "${name}".` } : { value: "" };
      return isDay(v) ? { value: v } : { value: "", error: `"${name}" needs a date.` };
    }
    case "select-input": {
      const v = clean(raw, 200);
      if (!v) return f.required ? { value: "", error: `Choose an option for "${name}".` } : { value: "" };
      return f.options.includes(v) ? { value: v } : { value: "", error: `Choose one of the options for "${name}".` };
    }
    default: {
      const v = clean(raw, f.type === "text-area" ? 5000 : 500);
      return v || !f.required ? { value: v } : { value: "", error: `Fill in "${name}".` };
    }
  }
};

// checkAnswers reads one signer's answers for their fields, or says what is missing.
export const checkAnswers = (mine: readonly FieldDef[], raw: Readonly<Record<string, unknown>>): Checked => {
  const results = mine.map((f) => [f.id, answer(f, raw[f.id])] as const);
  const errors = results.flatMap(([, r]) => (r.error ? [r.error] : []));
  return errors.length ? { ok: false, errors } : { ok: true, values: Object.fromEntries(results.map(([id, r]) => [id, r.value])) };
};

// formatDay shows a YYYY-MM-DD answer as "12 October 2026".
export const formatDay = (iso: string) =>
  isDay(iso) ? new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) : iso;

export const shownValue = (f: FieldDef, v: string) => (f.type === "date" ? formatDay(v) : f.type === "checkbox" ? (v === "yes" ? "Yes" : "No") : v);

// ----- HTML -----

export const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const safeHref = (href: string) => (/^(https?:|mailto:|#)/i.test(href.trim()) ? href.trim() : "#");

// Raw HTML in a contract is shown as text and links only go to the web or email, so a
// template can never run script in a signer's browser.
const marked = new Marked({
  gfm: true,
  breaks: false,
  renderer: {
    html(token: Tokens.HTML | Tokens.Tag) {
      return escapeHtml(token.text);
    },
    link(this: { parser: { parseInline: (t: Tokens.Generic[]) => string } }, token: Tokens.Link) {
      return `<a href="${escapeHtml(safeHref(token.href))}" rel="noopener" target="_blank">${this.parser.parseInline(token.tokens)}</a>`;
    },
    image(token: Tokens.Image) {
      return /^https:/i.test(token.href) ? `<img src="${escapeHtml(token.href)}" alt="${escapeHtml(token.text)}" loading="lazy">` : escapeHtml(token.text);
    },
  },
});

export const markdownHtml = (md: string) => marked.parse(md, { async: false }) as string;

// Unfilled placeholders show as a highlighted name, so a sender sees what is still to fill in.
const markPlaceholders = (html: string) => html.replace(/\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}/g, '<mark class="ph">$1</mark>');

// contractHtml renders the agreement; `field` draws each field for whoever is looking.
export const contractHtml = (parsed: Parsed, field: (f: FieldDef) => string) =>
  parsed.parts.map((p) => (p.kind === "md" ? markPlaceholders(markdownHtml(p.text)) : field(p.field))).join("\n");

// fieldPreview draws a field before anyone fills it in: its label, an empty line and who fills it.
export const fieldPreview = (f: FieldDef) =>
  `<div class="fld preview"><div class="fld-label">${escapeHtml(f.label)}${f.required ? "" : ' <span class="opt">Optional</span>'}</div><div class="fld-line"><span class="who">${WHO_LABEL[f.who]}</span>${
    f.type === "select-input" ? `<span class="opts">${f.options.map(escapeHtml).join(" · ")}</span>` : ""
  }</div></div>`;

// The inline Markdown tokens, for the PDF, which draws its own text.
export const lexer = (md: string) => marked.lexer(md);
