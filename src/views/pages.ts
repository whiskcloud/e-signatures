// The pages. Each is a function of plain data that answers HTML; routes load the data.
import { html, raw } from "hono/html";
import { contractHtml, fieldPreview, fillPlaceholders, parseContract, placeholderKeys, signersNeeded, WHO_LABEL, type Fill } from "../contract.js";
import { ACTION_LABEL, STATUS_LABEL, TABS, formatDate, formatWhen, signerColor, type Contract, type ContractStatus, type Signer, type Tab, type Template } from "../model.js";
import type { ApiKey, ContractRow, Delivery, EmailRow, EventRow, Settings } from "../store.js";
import { agreement } from "./agreement.js";
import { icon } from "./icons.js";
import { notice, type Html } from "./layout.js";

// json puts data in the page for its script; "<" is escaped so nothing in it can end the tag.
export const json = (id: string, data: unknown) => raw(`<script type="application/json" id="${id}">${JSON.stringify(data).replace(/</g, "\\u003c")}</script>`);

export const message = (title: string, body: string, link?: { href: string; label: string }) => html`<section class="result">
  <div class="seal bad">${icon.file}</div>
  <h1>${title}</h1>
  <p class="muted">${body}</p>
  ${link ? html`<a class="btn" href="${link.href}">${link.label}</a>` : ""}
</section>`;

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("") || "?";

export const statusBadge = (s: ContractStatus, test = false) => {
  const kind = s === "signed" ? "good" : s === "sent" ? "warn" : s === "draft" ? "" : "bad";
  const ico = s === "signed" ? icon.check : s === "sent" ? icon.clock : s === "draft" ? icon.pen : icon.ban;
  return html`<span class="badge ${kind}">${ico}${STATUS_LABEL[s]}</span>${test ? html` <span class="badge">Test</span>` : ""}`;
};

const person = (r: Pick<Signer, "position" | "name" | "status">) => html`<span class="person ${r.status}" title="${r.name}: ${r.status}">
  <span class="who" style="background:${r.status === "signed" ? "var(--good)" : r.status === "declined" ? "var(--bad)" : signerColor(r.position)}">${
    r.status === "signed" ? icon.check : r.status === "declined" ? icon.x : initials(r.name)
  }</span><span>${r.name || "Unnamed"}</span></span>`;

const shortDate = (d: Date, tz: string) => d.toLocaleDateString("en-US", { day: "numeric", month: "short", timeZone: tz });
const when = (c: Pick<Contract, "signed_at" | "sent_at" | "created_at">, tz: string) =>
  c.signed_at ? `Signed ${shortDate(c.signed_at, tz)}` : c.sent_at ? `Sent ${shortDate(c.sent_at, tz)}` : `Created ${shortDate(c.created_at, tz)}`;

const row = (c: ContractRow, tz: string) => {
  const signed = c.signers.filter((r) => r.status === "signed").length;
  return html`<a class="doc" href="/c/${c.id}">
    <span class="thumb">${c.status === "signed" ? html`<span class="tick">${icon.check}</span>` : ""}</span>
    <div style="min-width:0">
      <h3>${c.title}</h3>
      <div class="people">${c.signers.length ? c.signers.map(person) : html`<span class="muted small">No signers yet</span>`}</div>
    </div>
    <div class="end">
      <span>${statusBadge(c.status, c.test)}</span>
      ${c.status === "sent" ? html`<span class="progress" title="${signed} of ${c.signers.length} signed">${c.signers.map((r) => html`<i class="${r.status === "signed" ? "on" : ""}"></i>`)}</span>` : ""}
      <span class="when">${when(c, tz)}${c.source === "api" ? " · API" : ""}</span>
    </div>
  </a>`;
};

// ----- Contracts -----

export const home = (s: Settings, p: { rows: readonly ContractRow[]; tab: Tab; q: string; counts: Readonly<Record<string, number>>; templates: number; flash?: string }) => {
  const n = (k: string) => p.counts[k] ?? 0;
  const total = ["draft", "sent", "signed", "withdrawn", "expired"].reduce((a, k) => a + n(k), 0);
  const count = (t: Tab) => (t === "all" ? total : t === "waiting" ? n("sent") : t === "signed" ? n("signed") : t === "drafts" ? n("draft") : n("withdrawn") + n("expired"));
  return html`<div class="wrap">
  <div class="page-head">
    <div><h1>Contracts</h1></div>
    <a class="btn primary" href="/new">${icon.plus} New contract</a>
  </div>
  ${notice("good", p.flash)}
  <div class="stats">
    <a class="stat" href="/?tab=waiting"><b>${n("sent")}</b><span><i class="dot" style="background:var(--warn)"></i>Waiting</span></a>
    <a class="stat" href="/?tab=signed"><b>${n("signed")}</b><span><i class="dot" style="background:var(--good)"></i>Signed</span></a>
    <a class="stat" href="/?tab=drafts"><b>${n("draft")}</b><span><i class="dot" style="background:var(--line-strong)"></i>Drafts</span></a>
    <a class="stat" href="/templates"><b>${p.templates}</b><span><i class="dot" style="background:var(--accent)"></i>Templates</span></a>
  </div>
  <div class="toolbar">
    <nav class="pills" aria-label="Filter">${TABS.map((t) => html`<a href="/?tab=${t.key}${p.q ? `&q=${encodeURIComponent(p.q)}` : ""}"${p.tab === t.key ? raw(' aria-current="page"') : ""}>${t.label} <small>${count(t.key)}</small></a>`)}</nav>
    <form class="search" method="get" action="/"><input type="hidden" name="tab" value="${p.tab}">${icon.search}<input type="search" name="q" value="${p.q}" placeholder="Search title or signer" aria-label="Search"></form>
  </div>
  ${p.rows.length
    ? html`<div class="docs">${p.rows.map((c) => row(c, s.time_zone))}</div>`
    : html`<div class="empty" style="margin-bottom:80px"><div class="art">${icon.files}</div><h2>${p.q ? "Nothing matches" : total ? "Nothing here" : "No contracts yet"}</h2>${
        total ? "" : html`<p><a class="btn primary" href="/new">${icon.plus} New contract</a></p>`
      }</div>`}
</div>`;
};

const templateFacts = (t: Pick<Template, "markdown">) => {
  const parsed = parseContract(t.markdown);
  const keys = placeholderKeys(t.markdown).filter((k) => k !== "business_name");
  return { fields: parsed.fields.length, keys: keys.length, signers: signersNeeded(parsed.fields) };
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// Choosing a template is the first step of a new contract.
export const pickTemplate = (list: readonly Template[]) => html`<div class="wrap">
  <div class="page-head"><div><div class="crumbs"><a href="/">${icon.left} Contracts</a></div><h1>New contract</h1></div><a class="btn" href="/templates/new">${icon.plus} New template</a></div>
  ${list.length
    ? html`<div class="cards">${list.map((t) => {
        const f = templateFacts(t);
        return html`<a class="card link" href="/new?template=${t.id}"><h3>${t.title}</h3><p class="muted small">${plural(f.keys, "blank")} · ${plural(f.fields, "field")} · ${plural(f.signers, "signer")}</p><span class="btn primary small" style="margin-top:auto;align-self:flex-start">${icon.send} Use</span></a>`;
      })}</div>`
    : html`<div class="empty" style="margin-bottom:80px"><div class="art">${icon.template}</div><h2>No templates yet</h2><p><a class="btn primary" href="/templates/new">${icon.plus} New template</a></p></div>`}
</div>`;

export type ComposeValues = Readonly<{
  title: string;
  signers: readonly Readonly<{ name: string; email: string; company_name: string }>[];
  inOrder: boolean;
  placeholders: Readonly<Record<string, string>>;
  message: string;
}>;

const signerRow = (s: ComposeValues["signers"][number], i: number) => html`<li class="srow" style="--c:${signerColor(i + 1)}">
  <span class="n">${i + 1}</span>
  <div class="srow-fields">
    <input type="text" name="signer_name" maxlength="120" placeholder="Name" aria-label="Name" value="${s.name}">
    <input type="email" name="signer_email" maxlength="254" placeholder="Email" aria-label="Email" value="${s.email}">
    <input type="text" name="signer_company" maxlength="120" placeholder="Company (optional)" aria-label="Company" value="${s.company_name}">
  </div>
  <button class="btn small ghost remove" type="button" aria-label="Remove">${icon.trash}</button>
</li>`;

// The compose form: who signs, the blanks, and a live preview of the agreement as it will go.
export const compose = (
  s: Settings,
  p: { template: Pick<Template, "id" | "title" | "markdown">; values: ComposeValues; action: string; draftId?: string; errors?: readonly string[]; flash?: string },
) => {
  const parsed = parseContract(p.template.markdown);
  // Most agreements have two sides, so a new contract starts with two signer rows.
  const need = Math.max(signersNeeded(parsed.fields), p.draftId ? 1 : 2);
  const keys = placeholderKeys(p.template.markdown);
  const rows = p.values.signers.length >= need ? p.values.signers : [...p.values.signers, ...Array.from({ length: need - p.values.signers.length }, () => ({ name: "", email: "", company_name: "" }))];
  const fills: Record<string, Fill> = Object.fromEntries(Object.entries(p.values.placeholders).filter(([, v]) => v.trim()).map(([k, v]) => [k, { text: v }]));
  const roles = [...new Set(parsed.fields.map((f) => f.who))];
  return html`<div class="wrap">
  ${json("compose", { markdown: p.template.markdown })}
  <div class="page-head"><div><div class="crumbs"><a href="${p.draftId ? "/?tab=drafts" : "/new"}">${icon.left} ${p.draftId ? "Drafts" : "Templates"}</a></div><h1>${p.draftId ? "Draft" : "New contract"}</h1><p>${p.template.title}</p></div></div>
  ${notice("good", p.flash)}${notice("error", p.errors)}
  <div class="compose">
    <form class="panel" method="post" action="${p.action}" id="compose-form">
      <div class="field"><label for="title">Title</label><input id="title" name="title" type="text" maxlength="200" required value="${p.values.title}"></div>
      <h3 class="side-h">Signers <label class="switch" title="One after another"><input type="checkbox" name="in_order" value="1"${p.values.inOrder ? raw(" checked") : ""}><i></i>${icon.order}</label></h3>
      ${roles.length ? html`<p class="muted small" style="margin:-4px 0 10px">${roles.map((r) => WHO_LABEL[r]).join(" · ")}</p>` : ""}
      <ol class="srows" id="signers">${rows.map(signerRow)}</ol>
      <button class="btn small" type="button" id="add-signer">${icon.plus} Signer</button>
      ${keys.length
        ? html`<h3 class="side-h" style="margin-top:24px">Blanks</h3>
      ${keys.map(
        (k) => html`<div class="field"><label for="ph-${k}">${k.replace(/[_.-]+/g, " ").replace(/^./, (ch) => ch.toUpperCase())}</label><input id="ph-${k}" type="text" name="ph:${k}" data-ph="${k}" maxlength="2000" value="${p.values.placeholders[k] ?? ""}"></div>`,
      )}`
        : ""}
      <div class="field" style="margin-top:24px"><label for="message">Message</label><textarea id="message" name="message" maxlength="2000" placeholder="Optional">${p.values.message}</textarea></div>
      <p class="muted small">${s.expiry_days ? `Expires in ${s.expiry_days} days` : "Never expires"}${s.reminder_days ? ` · reminders every ${s.reminder_days} days` : ""}</p>
      <div class="row">
        <button class="btn primary big" type="submit" name="do" value="send">${icon.send} Send</button>
        <button class="btn" type="submit" name="do" value="draft">Save draft</button>
      </div>
    </form>
    <div class="paper" id="preview">${agreementPreview(p.values.title || p.template.title, fillPlaceholders(p.template.markdown, fills))}</div>
  </div>
  ${p.draftId
    ? html`<form method="post" action="/c/${p.draftId}/delete" data-confirm="Delete this draft?" style="margin:-56px 0 80px"><button class="btn small ghost danger" type="submit">${icon.trash} Delete draft</button></form>`
    : ""}
</div>`;
};

// The agreement before sending: blanks still to fill are highlighted, fields show who fills them.
export const agreementPreview = (title: string, markdown: string) =>
  raw(`<article class="agreement"><h1>${title.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`)}</h1>${contractHtml(parseContract(markdown), fieldPreview)}</article>`);

const trailIcon = (a: string) =>
  a === "signed" || a === "completed" ? icon.check : a === "declined" || a === "withdrawn" || a === "expired" ? icon.x : a === "sent" ? icon.send : a === "viewed" ? icon.eye : a === "reminded" ? icon.bell : a === "link_copied" ? icon.link : a === "emailed" ? icon.mail : icon.pen;
const trailClass = (a: string) => (a === "signed" || a === "completed" ? "good" : a === "declined" || a === "withdrawn" || a === "expired" ? "bad" : a === "sent" ? "accent" : "");

const signerState = (r: Signer, c: Contract, tz: string) =>
  r.status === "signed"
    ? html`<span class="badge good">${icon.check}Signed</span><span class="muted">${formatWhen(r.signed_at!, tz)}</span>`
    : r.status === "declined"
      ? html`<span class="badge bad">${icon.x}Declined</span>${r.decline_reason ? html`<span class="muted">"${r.decline_reason}"</span>` : ""}`
      : c.status !== "sent"
        ? html`<span class="badge">Not signed</span>`
        : r.status === "viewed"
          ? html`<span class="badge warn">${icon.eye}Opened</span><span class="muted">${formatWhen(r.viewed_at!, tz)}</span>`
          : r.status === "sent"
            ? html`<span class="badge warn">${r.send_email ? icon.mail : icon.link}${r.send_email ? "Emailed" : "Link only"}</span>${r.reminded_at ? html`<span class="muted">Reminded ${formatWhen(r.reminded_at, tz)}</span>` : ""}`
            : html`<span class="badge">${icon.clock}Up next</span>`;

const deliveryBadge = (d: Pick<Delivery, "status" | "last_status" | "last_error">) =>
  d.status === "delivered"
    ? html`<span class="badge good">${d.last_status ?? "OK"}</span>`
    : d.status === "failed"
      ? html`<span class="badge bad" title="${d.last_error}">Failed</span>`
      : d.status === "demo"
        ? html`<span class="badge">Demo</span>`
        : html`<span class="badge warn" title="${d.last_error}">${d.last_error ? "Retrying" : "Sending"}</span>`;

export const detail = (
  s: Settings,
  p: {
    c: Contract;
    signers: readonly Signer[];
    events: readonly EventRow[];
    emails: readonly EmailRow[];
    deliveries: readonly Delivery[];
    chainOk: boolean;
    canChange: boolean;
    links: Readonly<Record<number, string>>;
    flash?: string;
    demo: boolean;
  },
) => {
  const { c } = p;
  const tz = s.time_zone;
  return html`<div class="wrap">
  <div class="page-head">
    <div style="min-width:0">
      <div class="crumbs"><a href="/">${icon.left} Contracts</a></div>
      <h1>${c.title}</h1>
      <div class="row" style="margin-top:8px">${statusBadge(c.status, c.test)}<span class="muted small">${when(c, tz)}${c.source === "api" ? " · through the API" : ""}${
        c.status === "sent" && c.expires_at ? ` · expires ${formatDate(c.expires_at, tz)}` : ""
      }</span></div>
    </div>
    <div class="actions">
      ${c.signed_key ? html`<a class="btn primary" href="/c/${c.id}/signed.pdf">${icon.download} Signed PDF</a>` : c.status === "signed" ? html`<span class="btn busy" data-refresh="4">${icon.clock} Making the PDF</span>` : ""}
      ${c.template_id ? html`<a class="btn" href="/new?template=${c.template_id}">${icon.copy} Send again</a>` : ""}
      ${c.status === "sent" && p.canChange
        ? html`<form method="post" action="/c/${c.id}/withdraw" data-confirm="Withdraw this contract? Nobody can sign it after this." class="inline"><button class="btn ghost danger" type="submit">${icon.ban} Withdraw</button></form>`
        : ""}
    </div>
  </div>
  ${notice("good", p.flash)}
  ${c.closed_reason === "declined" ? notice("error", `Declined${p.signers.find((r) => r.status === "declined")?.decline_reason ? `: "${p.signers.find((r) => r.status === "declined")!.decline_reason}"` : ""}`) : ""}
  <div class="two">
    <div class="paper">${agreement({ contract: c, signers: p.signers, timeZone: tz })}</div>
    <div class="stack">
      <section class="panel">
        <div class="panel-head"><h3>${c.in_order ? "Signing order" : "Signers"}</h3><span class="muted small">${p.signers.filter((r) => r.status === "signed").length} of ${p.signers.length} signed</span></div>
        <ul class="signers">${p.signers.map(
          (r) => html`<li style="--c:${r.status === "signed" ? "var(--good)" : signerColor(r.position)}">
            <span class="n">${r.status === "signed" ? icon.check : c.in_order ? r.position : initials(r.name)}</span>
            <div style="min-width:0">
              <div class="name">${r.name}</div><div class="email">${[r.email, r.company_name].filter(Boolean).join(" · ") || "No email"}</div>
              <div class="state">${signerState(r, c, tz)}</div>
              ${c.status === "sent" && r.status !== "signed" && r.status !== "waiting" && p.links[r.id]
                ? html`<div class="tools">
                  <button class="btn small" type="button" data-copy="${p.links[r.id]}" data-log="/c/${c.id}/link/${r.id}">${icon.link} Copy link</button>
                  ${p.demo ? html`<a class="btn small" href="${p.links[r.id]}" target="_blank" rel="noopener">${icon.pen} Sign as ${r.name.split(/\s+/)[0]}</a>` : ""}
                  ${p.canChange && r.send_email && r.email ? html`<form method="post" action="/c/${c.id}/remind/${r.id}" class="inline"><button class="btn small ghost" type="submit">${icon.bell} Remind</button></form>` : ""}
                </div>`
                : ""}
            </div>
          </li>`,
        )}</ul>
      </section>
      <section class="panel">
        <div class="panel-head"><h3>Timeline</h3></div>
        <ol class="trail">${p.events.map(
          (e) => html`<li class="${trailClass(e.action)}"><span class="dot">${trailIcon(e.action)}</span><b>${ACTION_LABEL[e.action] ?? e.action}</b>
            <div class="meta">${formatWhen(e.at, tz)}${e.actor && e.actor !== "system" ? ` · ${e.actor}` : ""}${e.ip ? ` · ${e.ip}` : ""}</div>${e.detail ? html`<div class="meta">${e.detail}</div>` : ""}</li>`,
        )}</ol>
        <div class="chain ${p.chainOk ? "" : "bad"}">${p.chainOk ? icon.shield : icon.x} ${p.chainOk ? "Audit trail intact" : "Audit trail has been changed"}</div>
        ${c.content_sha256 ? html`<p class="muted small" style="margin:8px 0 0">Agreement SHA-256<br><span class="mono">${c.content_sha256}</span></p>` : ""}
        ${c.signed_sha256 ? html`<p class="muted small" style="margin:8px 0 0">Signed PDF SHA-256<br><span class="mono">${c.signed_sha256}</span></p>` : ""}
      </section>
      ${p.emails.length
        ? html`<section class="panel">
        <div class="panel-head"><h3>Emails</h3>${p.demo ? html`<span class="badge">Not sent in the demo</span>` : ""}</div>
        <div class="table-wrap"><table class="table"><tbody>${p.emails.map(
          (e) => html`<tr><td><b class="small">${e.subject}</b><div class="muted small">${e.to_email} · ${formatWhen(e.created_at, tz)}</div></td><td style="text-align:right">${
            e.status === "sent" ? html`<span class="badge good">Sent</span>` : e.status === "failed" ? html`<span class="badge bad" title="${e.error}">Failed</span>` : e.status === "demo" ? html`<span class="badge">Demo</span>` : html`<span class="badge warn">Sending</span>`
          }</td></tr>`,
        )}</tbody></table></div>
      </section>`
        : ""}
      ${p.deliveries.length
        ? html`<section class="panel">
        <div class="panel-head"><h3>Webhooks</h3>${p.demo ? html`<span class="badge">Not delivered in the demo</span>` : ""}</div>
        <div class="table-wrap"><table class="table"><tbody>${p.deliveries.map(
          (d) => html`<tr><td><b class="small mono">${d.event}</b><div class="muted small">${formatWhen(d.created_at, tz)}${d.attempts > 1 ? ` · ${d.attempts} tries` : ""}</div></td><td style="text-align:right">${deliveryBadge(d)}</td></tr>`,
        )}</tbody></table></div>
      </section>`
        : ""}
      ${c.metadata ? html`<section class="panel"><div class="panel-head"><h3>Metadata</h3></div><p class="mono" style="margin:0">${c.metadata}</p></section>` : ""}
    </div>
  </div>
</div>`;
};

// ----- Templates -----

export const templatesPage = (list: readonly Template[], flash?: string) => html`<div class="wrap">
  <div class="page-head"><div><h1>Templates</h1></div><a class="btn primary" href="/templates/new">${icon.plus} New template</a></div>
  ${notice("good", flash)}
  ${list.length
    ? html`<div class="cards">${list.map((t) => {
        const f = templateFacts(t);
        return html`<div class="card">
        <h3>${t.title}</h3>
        <p class="muted small">${plural(f.keys, "blank")} · ${plural(f.fields, "field")} · ${plural(f.signers, "signer")}</p>
        <p class="muted small mono" style="margin-top:-6px">${t.id}</p>
        <div class="row" style="margin-top:auto">
          <a class="btn primary small" href="/new?template=${t.id}">${icon.send} Use</a>
          <a class="btn small ghost" href="/templates/${t.id}">${icon.pen} Edit</a>
        </div>
      </div>`;
      })}</div>`
    : html`<div class="empty" style="margin-bottom:80px"><div class="art">${icon.template}</div><h2>No templates yet</h2><p><a class="btn primary" href="/templates/new">${icon.plus} New template</a></p></div>`}
</div>`;

const CHEATS: readonly (readonly [string, string])[] = [
  ["Heading", "## 1. Payment"],
  ["Bold, italic", "**bold** and *italic*"],
  ["List", "- First point\n- Second point"],
  ["Blank to fill when sending", "{{client_name}}"],
  ["Text the signer types", 'Job title `{"line_type": "text-input", "input_type": "only_second_signer"}`'],
  ["Longer text", 'Notes `{"line_type": "text-area", "input_type": "every_signer", "input_required": "no"}`'],
  ["Date", 'Start date `{"line_type": "date", "input_type": "only_last_signer"}`'],
  ["Choice", 'Pay `{"line_type": "select-input", "input_type": "only_second_signer", "select_values": "Weekly\\nMonthly"}`'],
  ["Checkbox", 'I agree to the terms `{"line_type": "checkbox", "input_type": "every_signer", "input_required": "yes"}`'],
];

export const templateEditor = (p: { t?: Pick<Template, "id" | "title" | "markdown">; title: string; markdown: string; errors?: readonly string[]; flash?: string }) => html`<div class="wrap">
  <div class="page-head">
    <div><div class="crumbs"><a href="/templates">${icon.left} Templates</a></div><h1>${p.t ? "Edit template" : "New template"}</h1>${p.t ? html`<p class="mono">${p.t.id}</p>` : ""}</div>
    ${p.t ? html`<div class="actions"><a class="btn primary" href="/new?template=${p.t.id}">${icon.send} Use</a></div>` : ""}
  </div>
  ${notice("good", p.flash)}${notice("error", p.errors)}
  <div class="compose wide">
    <form class="panel" method="post" action="${p.t ? `/templates/${p.t.id}` : "/templates/new"}" id="template-form">
      <div class="field"><label for="title">Title</label><input id="title" name="title" type="text" maxlength="200" required value="${p.title}"></div>
      <div class="field"><label for="markdown">Agreement</label><textarea id="markdown" name="markdown" class="code" maxlength="100000" spellcheck="true" required>${p.markdown}</textarea></div>
      <div id="problems"></div>
      <div class="row"><button class="btn primary" type="submit">${icon.check} Save</button></div>
      <details class="cheats">
        <summary>Markdown and fields</summary>
        <dl>${CHEATS.map(([label, code]) => html`<dt>${label}</dt><dd><code>${code}</code></dd>`)}</dl>
        <p class="muted small">input_type: ${Object.keys(WHO_LABEL).join(", ")}</p>
      </details>
    </form>
    <div class="paper" id="preview">${agreementPreview(p.title || "Untitled", p.markdown)}</div>
  </div>
  ${p.t
    ? html`<form method="post" action="/templates/${p.t.id}/delete" data-confirm="Delete this template? Contracts already sent keep their text." style="margin:-56px 0 80px"><button class="btn small ghost danger" type="submit">${icon.trash} Delete template</button></form>`
    : ""}
</div>`;

// ----- Settings -----

const ZONES = ["America/New_York", "America/Chicago", "America/Denver", "America/Phoenix", "America/Los_Angeles", "America/Anchorage", "Pacific/Honolulu", "Europe/London", "Europe/Berlin", "Asia/Singapore", "Asia/Tokyo", "Australia/Sydney", "UTC"];

export const settingsPage = (
  s: Settings,
  p: { canEdit: boolean; flash?: string; errors?: readonly string[]; keys: readonly ApiKey[]; newKey?: string; deliveries: readonly Delivery[]; base: string; demo: boolean },
) => {
  const off = p.canEdit ? "" : raw(" disabled");
  const tz = s.time_zone;
  return html`<div class="wrap" style="max-width:820px">
  <div class="page-head"><div><h1>Settings</h1></div></div>
  ${notice("good", p.flash)}${notice("error", p.errors)}
  ${p.canEdit ? "" : notice("", "Only owners and admins can change these.")}
  <form class="panel" method="post" action="/settings">
    <div class="grid-2">
      <div class="field"><label for="business_name">Business name</label><input id="business_name" name="business_name" type="text" maxlength="80" required value="${s.business_name}"${off}></div>
      <div class="field"><label for="accent">Color</label><input id="accent" name="accent" type="color" value="${s.accent}"${off}></div>
      <div class="field"><label for="reply_to">Replies go to</label><input id="reply_to" name="reply_to" type="email" maxlength="254" value="${s.reply_to}" placeholder="you@yourbusiness.com"${off}></div>
      <div class="field"><label for="time_zone">Time zone</label><select id="time_zone" name="time_zone"${off}>${[...new Set([s.time_zone, ...ZONES])].map((z) => html`<option${z === s.time_zone ? raw(" selected") : ""}>${z}</option>`)}</select></div>
      <div class="field"><label for="expiry_days">Expire after (days)</label><input id="expiry_days" name="expiry_days" type="number" min="0" max="365" value="${s.expiry_days}"${off}></div>
      <div class="field"><label for="reminder_days">Remind every (days)</label><input id="reminder_days" name="reminder_days" type="number" min="0" max="30" value="${s.reminder_days}"${off}></div>
    </div>
    <div class="field"><label for="webhook_url">Webhook URL</label><input id="webhook_url" name="webhook_url" type="url" maxlength="500" value="${s.webhook_url}" placeholder="https://example.com/webhooks/sign"${off}></div>
    ${p.canEdit ? html`<button class="btn primary" type="submit">Save</button>` : ""}
  </form>

  <section class="panel" style="margin-top:20px" id="api">
    <div class="panel-head"><h3>API</h3><span class="mono muted">${p.base}/api</span></div>
    ${p.newKey
      ? html`<div class="notice good key-once" role="status">${icon.check}<div style="min-width:0"><b>Copy this key now. It won't be shown again.</b><div class="row" style="margin-top:8px"><code class="mono">${p.newKey}</code><button class="btn small" type="button" data-copy="${p.newKey}">${icon.copy} Copy</button></div></div></div>`
      : ""}
    ${p.keys.length
      ? html`<div class="table-wrap"><table class="table"><thead><tr><th>Key</th><th>Created</th><th>Last used</th><th></th></tr></thead><tbody>${p.keys.map(
          (k) => html`<tr><td><b class="small">${k.label}</b><div class="mono muted">${k.prefix}…</div></td><td class="small">${formatWhen(k.created_at, tz)}<div class="muted">${k.created_by}</div></td><td class="small">${k.last_used_at ? formatWhen(k.last_used_at, tz) : "Never"}</td><td style="text-align:right">${
            p.canEdit ? html`<form method="post" action="/settings/keys/${k.id}/revoke" data-confirm="Revoke this key? Anything using it stops working." class="inline"><button class="btn small ghost danger" type="submit">Revoke</button></form>` : ""
          }</td></tr>`,
        )}</tbody></table></div>`
      : ""}
    ${p.canEdit
      ? html`<form method="post" action="/settings/keys" class="row" style="margin-top:14px"><input type="text" name="label" maxlength="60" placeholder="Key name, like Website" aria-label="Key name" required style="flex:1;width:auto"><button class="btn" type="submit">${icon.plus} New key</button></form>`
      : ""}
    <pre class="snippet"><code>curl ${p.base}/api/v1/templates -H "Authorization: Bearer $SIGN_API_KEY"

curl ${p.base}/api/v1/contracts -H "Authorization: Bearer $SIGN_API_KEY" \\
  -H "content-type: application/json" \\
  -d '{"template_id": "t…", "signers": [{"name": "James Carter", "email": "james@example.com"}],
       "placeholder_fields": [{"placeholder_key": "counterparty", "replace_with_text": "Bluebird Design"}]}'</code></pre>
  </section>

  <section class="panel" style="margin-top:20px;margin-bottom:80px" id="webhooks">
    <div class="panel-head"><h3>Webhooks</h3>${p.demo ? html`<span class="badge">Not delivered in the demo</span>` : ""}</div>
    ${p.canEdit
      ? html`<div class="field"><span class="label">Signing secret</span><div class="row"><code class="mono secret" data-secret>${s.webhook_secret}</code><button class="btn small" type="button" data-copy="${s.webhook_secret}">${icon.copy} Copy</button><form method="post" action="/settings/webhook-secret" data-confirm="Make a new secret? Receivers must switch to it." class="inline"><button class="btn small ghost" type="submit">New secret</button></form></div><span class="muted small">X-Signature-SHA256 = HMAC-SHA256(secret, body), hex</span></div>`
      : ""}
    ${p.deliveries.length
      ? html`<div class="table-wrap"><table class="table"><thead><tr><th>Event</th><th>Contract</th><th>When</th><th></th></tr></thead><tbody>${p.deliveries.map(
          (d) => html`<tr><td class="mono">${d.event}</td><td>${d.contract_id ? html`<a class="mono" href="/c/${d.contract_id}">${d.contract_id}</a>` : ""}</td><td class="small">${formatWhen(d.created_at, tz)}</td><td style="text-align:right">${deliveryBadge(d)}</td></tr>`,
        )}</tbody></table></div>`
      : html`<p class="muted small" style="margin:0">No deliveries yet</p>`}
  </section>
</div>`;
};

// ----- Signing -----

export type SignView = Readonly<{
  token: string;
  business: string;
  from: string;
  contract: Contract;
  signers: readonly Signer[];
  me: Signer;
  state: "sign" | "wait" | "signed" | "done";
  waitingOn: string;
  timeZone: string;
}>;

const signNotice = (v: SignView): Html | string =>
  v.state === "wait"
    ? html`<p class="sign-note">${icon.clock} Waiting for ${v.waitingOn} to sign first</p>`
    : v.state === "signed"
      ? html`<p class="sign-note good">${icon.check} You've signed${v.waitingOn ? html` · waiting for ${v.waitingOn}` : ""}</p>`
      : v.state === "done"
        ? html`<p class="sign-note good">${icon.check} Signed by everyone</p>`
        : "";

// The signing page is the agreement itself, plain, with the signer's fields in place and one
// button at the bottom.
export const signPage = (v: SignView) => html`${v.state === "sign" ? json("sign", { token: v.token, name: v.me.name }) : ""}
<div class="sign-page">
  <p class="sign-from">${v.from}</p>
  ${signNotice(v)}
  ${agreement({ contract: v.contract, signers: v.signers, me: v.state === "sign" ? v.me : undefined, timeZone: v.timeZone })}
  ${v.state === "sign" ? html`<p class="decline"><button type="button" class="linkish" id="decline-open">Decline to sign</button></p>` : ""}
</div>
${v.state === "sign"
  ? html`<div class="tap"><button class="btn primary big" type="button" id="tap">Tap to sign</button></div>`
  : v.state === "done"
    ? html`<div class="tap">${v.contract.signed_key ? html`<a class="btn primary big" href="/s/${v.token}/signed.pdf">${icon.download} Download PDF</a>` : html`<span class="btn big busy" data-refresh="3">${icon.clock} Making the PDF</span>`}</div>`
    : ""}`;

export const signClosed = (kind: "declined" | "youDeclined" | "withdrawn" | "expired", p: { title: string; from: string }) => {
  const head = { declined: "Declined", youDeclined: "You declined", withdrawn: "Withdrawn", expired: "Expired" }[kind];
  const body = {
    declined: `"${p.title}" can't be signed any more.`,
    youDeclined: `${p.from} has been told you declined "${p.title}".`,
    withdrawn: `${p.from} withdrew "${p.title}".`,
    expired: `"${p.title}" wasn't signed in time. Ask ${p.from} for a new link.`,
  }[kind];
  return html`<section class="result">
    <div class="seal bad">${icon.ban}</div>
    <h1>${head}</h1>
    <p class="muted">${body}</p>
  </section>`;
};

// ----- Verify -----

export const verifyPage = () => html`<section class="verify">
  <h1>Verify a signed PDF</h1>
  <p class="muted">Checked in your browser. The file isn't uploaded.</p>
  <label class="drop" id="vdrop">
    <span class="art">${icon.shield}</span>
    <b>Drop a PDF here</b>
    <span class="muted">or tap to choose one</span>
    <input type="file" accept="application/pdf,.pdf" id="vfile">
  </label>
  <div id="verdict" aria-live="polite"></div>
</section>`;
