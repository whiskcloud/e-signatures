// The page shell: head, header and footer. `staff` pages get the menu; signing and public
// pages get only the business's name.
import { html, raw } from "hono/html";
import type { HtmlEscapedString } from "hono/utils/html";
import { isColor } from "../model.js";
import type { Settings } from "../store.js";
import type { Identity } from "../whisk.js";
import { icon } from "./icons.js";

export type Html = HtmlEscapedString | Promise<HtmlEscapedString>;
export type Nav = "contracts" | "templates" | "settings";

export type Page = Readonly<{
  s: Settings;
  id: Identity;
  title: string;
  body: Html;
  nav?: Nav;
  kind?: "staff" | "signing" | "public";
  demo?: boolean;
  scripts?: readonly string[];
}>;

const VERSION = "2";
const current = (on: boolean) => (on ? raw(' aria-current="page"') : "");

export const head = (s: Settings, title: string, scripts: readonly string[] = []) => {
  const accent = isColor(s.accent) ? s.accent : "#e85d2a";
  return html`<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex">
<title>${title === s.business_name ? title : `${title} · ${s.business_name}`}</title>
<link rel="preload" href="/assets/figtree-latin-wght-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/assets/app.css?v=${VERSION}">
<style>:root { --accent: ${raw(accent)}; }</style>
<link rel="icon" href="data:image/svg+xml,${raw(encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6" fill="${accent}"/></svg>`))}">
<script src="/assets/app.js?v=${VERSION}" type="module"></script>
${scripts.map((src) => html`<script src="/assets/${src}.js?v=${VERSION}" type="module"></script>`)}`;
};

export const layout = ({ s, id, title, body, nav, kind = "staff", demo = false, scripts = [] }: Page) => html`<!doctype html>
<html lang="en">
<head>${head(s, title, scripts)}</head>
<body class="${kind === "signing" ? "signing" : ""}">
${demo && id.userId === "demo-guest" ? html`<div class="demo-bar">You're looking around a demo. Emails aren't sent, and everything resets each night. <a href="/demo/leave">Leave demo</a></div>` : ""}
${kind === "signing" ? "" : html`<header class="site-header">
  <div class="wrap">
    <a class="brand" href="/"><span class="brand-dot"></span>${s.business_name}</a>
    ${kind === "staff" && id.audience === "team"
      ? html`<nav class="nav" aria-label="Main">
      <a href="/"${current(nav === "contracts")}>${icon.files}<span class="label">Contracts</span></a>
      <a href="/templates"${current(nav === "templates")}>${icon.template}<span class="label">Templates</span></a>
      <a href="/settings"${current(nav === "settings")}>${icon.settings}<span class="label">Settings</span></a>
      ${id.userId === "demo-guest" ? "" : html`<a href="/.whisk/logout?return=/" title="Signed in as ${id.email}">Sign out</a>`}
    </nav>`
      : html`<nav class="nav"><a href="/verify">${icon.shield}<span class="label">Verify a PDF</span></a></nav>`}
  </div>
</header>`}
<main>${body}</main>
${kind === "signing" ? "" : html`<footer class="site"><div class="wrap spread"><span>${s.business_name}</span><span><a href="/verify">Verify a signed PDF</a> · Runs on <a href="https://whisk.run">Whisk</a></span></div></footer>`}
</body>
</html>`;

export const notice = (kind: "good" | "error" | "", text?: string | readonly string[]) =>
  !text || (Array.isArray(text) && text.length === 0)
    ? ""
    : html`<div class="notice ${kind}" role="${kind === "error" ? "alert" : "status"}">${kind === "error" ? icon.x : icon.check}${
        Array.isArray(text) ? (text.length === 1 ? html`<span>${text[0]}</span>` : html`<ul>${text.map((t) => html`<li>${t}</li>`)}</ul>`) : html`<span>${text}</span>`
      }</div>`;
