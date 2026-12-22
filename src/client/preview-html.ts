import { contractHtml, escapeHtml, fieldPreview, fillPlaceholders, parseContract, type Fill } from "../contract.js";

export const previewHtml = (title: string, markdown: string) =>
  `<article class="agreement"><h1>${escapeHtml(title.trim() || "Untitled")}</h1>${contractHtml(parseContract(markdown), fieldPreview)}</article>`;

export const filled = (markdown: string, inputs: readonly Readonly<{ key: string; value: string }>[]) => {
  const fills: Record<string, Fill> = Object.fromEntries(inputs.filter((i) => i.value.trim()).map((i) => [i.key, { text: i.value }]));
  return fillPlaceholders(markdown, fills);
};
