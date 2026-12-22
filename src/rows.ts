import { eventHash, type Contract, type EventFacts, type Signer, type SignerInput } from "./model.js";
import type { Actor, Draft } from "./store.js";

export const likePattern = (q: string) => `%${q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;

export const eventFacts = (contractId: string, action: string, who: Actor, detail: string, at: Date): EventFacts => ({
  contract_id: contractId,
  at,
  action,
  actor: who.actor,
  ip: who.ip ?? "",
  user_agent: (who.userAgent ?? "").slice(0, 300),
  detail,
});

export const chainedEvent = (facts: EventFacts, prev: string) => ({ ...facts, prev_hash: prev, hash: eventHash(prev, facts) });

export const isLockedDraft = (existing: Readonly<{ status: string }> | undefined) => !!existing && existing.status !== "draft";
export const isDraft = (c: Readonly<{ status: string }> | undefined) => c?.status === "draft";
export const isSent = (c: Readonly<{ status: string }> | undefined) => c?.status === "sent";
export const maySign = (c: Readonly<{ status: string }> | undefined, me: Readonly<{ status: string }> | undefined) => isSent(c) && me?.status !== "signed" && me?.status !== "declined";

export const chaseable = (c: Pick<Contract, "id" | "status">, r: Signer | undefined): Signer | undefined =>
  r?.contract_id === c.id && c.status === "sent" && (r.status === "sent" || r.status === "viewed") ? r : undefined;

export const signerOf = (c: Pick<Contract, "id">, r: Signer | undefined): Signer | undefined => (r?.contract_id === c.id ? r : undefined);

export const contractFields = (d: Draft) => ({
  title: d.title,
  markdown: d.markdown,
  placeholders: d.placeholders,
  field_defaults: d.fieldDefaults,
  in_order: d.inOrder,
  test: d.test,
  metadata: d.metadata,
  message: d.message,
  request_subject: d.requestSubject,
  webhook_url: d.webhookUrl,
});

export const createdDetail = (source: Draft["source"]) => (source === "api" ? "Through the API" : "");

export const signedDetail = (kind: "drawn" | "typed") => `${kind === "typed" ? "Typed" : "Drawn"} signature · tapped Sign to sign electronically`;

export const signerRows = (contractId: string, list: readonly SignerInput[]) =>
  list.map((s, i) => ({ contract_id: contractId, position: i + 1, name: s.name, email: s.email, company_name: s.company_name, send_email: s.send_email, redirect_url: s.redirect_url }));
