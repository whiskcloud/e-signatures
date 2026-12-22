import { text } from "./http.js";
import type { Identity } from "./identity.js";
import { readContractInput, TABS, type Contract, type Tab } from "./model.js";
import type { ComposeValues } from "./views/pages.js";

export type Form = Readonly<Record<string, string | File | (string | File)[]>>;

export const ownerOf = (id: Identity) => ({ id: id.userId ?? "", name: id.name || id.email || "", email: id.email ?? "" });

const many = (v: Form[string] | undefined): readonly string[] => (Array.isArray(v) ? v : v === undefined ? [] : [v]).map((x) => (typeof x === "string" ? x : ""));

export const wantsSending = (form: Form) => many(form.do).includes("send");

export const valuesFrom = (form: Form): ComposeValues => {
  const names = many(form.signer_name);
  const emails = many(form.signer_email);
  const companies = many(form.signer_company);
  return {
    title: text(form.title, 200),
    signers: names
      .map((n, i) => ({ name: text(n, 120), email: text(emails[i], 254).toLowerCase(), company_name: text(companies[i], 120) }))
      .filter((s) => s.name || s.email || s.company_name),
    inOrder: many(form.in_order).includes("1"),
    placeholders: Object.fromEntries(Object.entries(form).flatMap(([k, v]) => (k.startsWith("ph:") ? [[k.slice(3), text(many(v)[0], 2000)]] : []))),
    message: text(form.message, 2000),
  };
};

export const inputFrom = (v: ComposeValues, fallbackTitle: string) =>
  readContractInput(
    {
      title: v.title,
      signers: v.signers.map((s) => ({ ...s, send_email: !!s.email })),
      in_order: v.inOrder,
      placeholders: v.placeholders,
      message: v.message,
    },
    fallbackTitle,
  );

export const valuesOfDraft = (c: Contract, signers: readonly { name: string; email: string; company_name: string }[]): ComposeValues => ({
  title: c.title,
  signers: signers.map((s) => ({ name: s.name, email: s.email, company_name: s.company_name })),
  inOrder: c.in_order,
  placeholders: Object.fromEntries(Object.entries(c.placeholders).map(([k, f]) => [k, f.text ?? f.markdown ?? ""])),
  message: c.message,
});

export const tabFrom = (key: string | undefined) => (TABS.find((t) => t.key === key)?.key ?? "all") as Tab;

export const savedAs = (sending: boolean) => (sending ? "sent" : "saved");
