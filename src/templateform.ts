import { templateProblems } from "./contract.js";
import { canChange, type Identity } from "./identity.js";
import type { Template } from "./model.js";

export const BLANK_TEMPLATE =
  "This agreement is between **{{business_name}}** and **{{client_name}}**.\n\n## 1. The work\n\n{{description}}\n\n## 2. Payment\n\nThe client pays {{amount}} within 20 days of each invoice.\n\nPurchase order number `{\"line_type\": \"text-input\", \"input_type\": \"only_second_signer\", \"input_required\": \"no\"}`\n";

export const readMarkdown = (v: unknown) => (typeof v === "string" ? v.replace(/\r\n?/g, "\n").slice(0, 100_000) : "");

export const changeProblems = (id: Identity, t: Template, title: string, markdown: string) => [
  ...(canChange(id, t.created_by) ? [] : ["Only the person who made this template, or an owner or admin, can change it."]),
  ...templateProblems(title, markdown),
];
