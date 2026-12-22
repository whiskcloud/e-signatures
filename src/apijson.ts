import { parseContract, placeholderKeys, WHO_LABEL } from "./contract.js";
import { isEmail, type ContractStatus, type Template } from "./model.js";
import type { ApiKey } from "./store.js";

export const keyShaped = (raw: string) => (/^sk_[A-Za-z0-9_-]{20,}$/.test(raw) ? raw : undefined);

export const keyActorName = (k: ApiKey) => `API key "${k.label}"`;
export const keyOwner = (k: ApiKey) => ({ id: `key:${k.id}`, name: k.label, email: isEmail(k.created_by) ? k.created_by : "" });

export const jsonObject = (b: unknown): Record<string, unknown> => (b && typeof b === "object" && !Array.isArray(b) ? (b as Record<string, unknown>) : {});

export const templateJson = (t: Template, full: boolean) => {
  const fields = parseContract(t.markdown).fields;
  return {
    template_id: t.id,
    title: t.title,
    created_at: t.created_at,
    updated_at: t.updated_at,
    ...(full
      ? {
          markdown: t.markdown,
          placeholder_fields: placeholderKeys(t.markdown).map((k) => ({ placeholder_key: k })),
          signer_fields: fields.map((f) => ({ signer_field_id: f.id, label: f.label, line_type: f.type, input_type: f.who, signer: WHO_LABEL[f.who], required: f.required, select_values: f.options.length ? f.options : undefined })),
        }
      : {}),
  };
};

export const sentMarkdown = (v: unknown, existing: string | undefined) => (typeof v === "string" ? v.replace(/\r\n?/g, "\n").slice(0, 100_000) : existing ?? "");

export const STATUSES: readonly ContractStatus[] = ["draft", "sent", "signed", "withdrawn", "expired"];

export const unknownStatus = (status: string | undefined) => !!status && !STATUSES.includes(status as ContractStatus);
export const listedStatuses = (status: string | undefined) => (status ? [status as ContractStatus] : STATUSES);

export const pageSize = (limit: string | undefined) => Math.min(100, Math.max(1, Number(limit) || 50));

export const asDraft = (v: unknown) => v === "yes" || v === true;

export const expiryHours = (v: unknown) => {
  const hours = Number(v);
  return Number.isFinite(hours) && hours > 0 ? Math.min(hours, 24 * 365) : null;
};
