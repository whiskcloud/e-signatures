// Reading and writing rows. Each function is one small query or one short transaction;
// decisions live in model.ts and contract.ts.
import { createHash, randomBytes } from "node:crypto";
import { sql, type Tx } from "./db.js";
import { eventHash, genesis, idFrom, tabStatuses, type Contract, type ContractStatus, type Signer, type SignerInput, type Tab, type Template } from "./model.js";
import type { Answers, Fill } from "./contract.js";

// ----- Settings -----

export type Settings = Readonly<{
  business_name: string;
  accent: string;
  reply_to: string;
  expiry_days: number;
  reminder_days: number;
  time_zone: string;
  webhook_url: string;
  secret: string;
  webhook_secret: string;
}>;

export const settings = async (): Promise<Settings> =>
  (await sql<Settings[]>`select business_name, accent, reply_to, expiry_days, reminder_days, time_zone, webhook_url, secret, webhook_secret from settings where id = 1`)[0];

export const saveSettings = (s: Omit<Settings, "secret" | "webhook_secret">) =>
  sql`update settings set business_name = ${s.business_name}, accent = ${s.accent}, reply_to = ${s.reply_to}, expiry_days = ${s.expiry_days},
    reminder_days = ${s.reminder_days}, time_zone = ${s.time_zone}, webhook_url = ${s.webhook_url}, updated_at = now() where id = 1`;

export const newWebhookSecret = () => sql`update settings set webhook_secret = ${`whsec_${randomBytes(24).toString("base64url")}`} where id = 1`;

// ----- Templates -----

export const newTemplateId = () => idFrom(randomBytes(12), "t");
export const templates = () => sql<Template[]>`select id, title, markdown, created_by, created_at, updated_at from templates order by title`;
export const templateById = async (id: string): Promise<Template | undefined> =>
  (await sql<Template[]>`select id, title, markdown, created_by, created_at, updated_at from templates where id = ${id}`)[0];
export const saveTemplate = async (id: string, title: string, markdown: string, by: string) => {
  await sql`insert into templates (id, title, markdown, created_by) values (${id}, ${title}, ${markdown}, ${by})
    on conflict (id) do update set title = excluded.title, markdown = excluded.markdown, updated_at = now()`;
  return id;
};
export const deleteTemplate = (id: string) => sql`delete from templates where id = ${id}`;

// ----- Contracts -----

const contractCols = sql`id, template_id, title, markdown, content_sha256, placeholders, field_defaults, status, in_order, test, source, metadata, message,
  request_subject, webhook_url, owner_id, owner_name, owner_email, signed_key, signed_sha256, created_at, sent_at, signed_at, expires_at, closed_reason`;
const signerCols = sql`id, contract_id, position, name, email, company_name, send_email, redirect_url, status, field_values, signature, signature_kind,
  sent_at, viewed_at, signed_at, reminded_at, decline_reason, ip, user_agent`;

export const newContractId = () => idFrom(randomBytes(12), "c");

export type ContractRow = Contract & { signers: readonly Pick<Signer, "position" | "name" | "email" | "status">[] };

// listContracts: the newest contracts on a tab, each with its signers.
export const listContracts = (tab: Tab, q: string, limit = 200) => {
  const statuses = tabStatuses(tab) as ContractStatus[];
  const like = `%${q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
  return sql<ContractRow[]>`select ${contractCols},
      coalesce((select json_agg(json_build_object('position', s.position, 'name', s.name, 'email', s.email, 'status', s.status) order by s.position)
        from signers s where s.contract_id = c.id), '[]') as signers
    from contracts c
    where status = any(${statuses})
      and (${q} = '' or title ilike ${like} or exists (select 1 from signers s where s.contract_id = c.id and (s.name ilike ${like} or s.email ilike ${like})))
    order by coalesce(signed_at, sent_at, created_at) desc limit ${limit}`;
};

export const statusCounts = async (): Promise<Readonly<Record<string, number>>> =>
  Object.fromEntries((await sql<{ status: string; n: number }[]>`select status, count(*)::int as n from contracts group by status`).map((r) => [r.status, r.n]));

export const contractById = async (id: string): Promise<Contract | undefined> => (await sql<Contract[]>`select ${contractCols} from contracts c where id = ${id}`)[0];
export const signers = (contractId: string) => sql<Signer[]>`select ${signerCols} from signers where contract_id = ${contractId} order by position`;
export const signerById = async (id: number): Promise<Signer | undefined> => (await sql<Signer[]>`select ${signerCols} from signers where id = ${id}`)[0];

// ----- The audit trail -----

export type Actor = Readonly<{ actor: string; ip?: string; userAgent?: string }>;

// addEvent appends to a contract's trail inside the caller's transaction. Locking the contract
// row first keeps two signers finishing at once from forking the hash chain.
export const addEvent = async (tx: Tx, contractId: string, action: string, who: Actor, detail = "") => {
  await tx`select id from contracts where id = ${contractId} for update`;
  const [last] = await tx<{ hash: string }[]>`select hash from events where contract_id = ${contractId} order by id desc limit 1`;
  const facts = { contract_id: contractId, at: new Date(), action, actor: who.actor, ip: who.ip ?? "", user_agent: (who.userAgent ?? "").slice(0, 300), detail };
  const prev = last?.hash ?? genesis(contractId);
  await tx`insert into events (contract_id, at, action, actor, ip, user_agent, detail, prev_hash, hash)
    values (${contractId}, ${facts.at}, ${action}, ${facts.actor}, ${facts.ip}, ${facts.user_agent}, ${detail}, ${prev}, ${eventHash(prev, facts)})`;
};

export type EventRow = Readonly<{ id: number; contract_id: string; at: Date; action: string; actor: string; ip: string; user_agent: string; detail: string; prev_hash: string; hash: string }>;
export const events = (contractId: string) =>
  sql<EventRow[]>`select id, contract_id, at, action, actor, ip, user_agent, detail, prev_hash, hash from events where contract_id = ${contractId} order by id`;

export const logEvent = (contractId: string, action: string, who: Actor, detail = "") => sql.begin((tx) => addEvent(tx, contractId, action, who, detail));

// ----- Changes -----

export type Draft = Readonly<{
  id: string;
  templateId: string | null;
  title: string;
  markdown: string;
  placeholders: Readonly<Record<string, Fill>>;
  fieldDefaults: Readonly<Record<string, string>>;
  inOrder: boolean;
  test: boolean;
  source: "dashboard" | "api";
  metadata: string;
  message: string;
  requestSubject: string;
  webhookUrl: string;
  owner: Readonly<{ id: string; name: string; email: string }>;
  signers: readonly SignerInput[];
}>;

const writeSigners = async (tx: Tx, contractId: string, list: readonly SignerInput[]) => {
  await tx`delete from signers where contract_id = ${contractId}`;
  if (list.length)
    await tx`insert into signers ${tx(list.map((s, i) => ({ contract_id: contractId, position: i + 1, name: s.name, email: s.email, company_name: s.company_name, send_email: s.send_email, redirect_url: s.redirect_url })))}`;
};

// saveDraft writes a new draft, or replaces an existing draft's details and signers.
export const saveDraft = (d: Draft, who: Actor) =>
  sql.begin(async (tx) => {
    const [existing] = await tx<{ status: string }[]>`select status from contracts where id = ${d.id} for update`;
    if (existing && existing.status !== "draft") return false;
    const row = {
      title: d.title,
      markdown: d.markdown,
      placeholders: sql.json(d.placeholders as never),
      field_defaults: sql.json(d.fieldDefaults as never),
      in_order: d.inOrder,
      test: d.test,
      metadata: d.metadata,
      message: d.message,
      request_subject: d.requestSubject,
      webhook_url: d.webhookUrl,
    };
    if (existing) await tx`update contracts set ${tx(row)} where id = ${d.id}`;
    else {
      await tx`insert into contracts ${tx({ ...row, id: d.id, template_id: d.templateId, content_sha256: "", source: d.source, owner_id: d.owner.id, owner_name: d.owner.name, owner_email: d.owner.email })}`;
      await addEvent(tx, d.id, "created", who, d.source === "api" ? "Through the API" : "");
    }
    await writeSigners(tx, d.id, d.signers);
    return true;
  });

// send moves a draft out for signing with its final text: the signers whose turn it is are
// marked sent.
export const send = (contractId: string, markdown: string, contentSha: string, firstIds: readonly number[], expiresAt: Date | null, who: Actor) =>
  sql.begin(async (tx) => {
    const [c] = await tx<{ status: string }[]>`select status from contracts where id = ${contractId} for update`;
    if (c?.status !== "draft") return false;
    await tx`update contracts set status = 'sent', markdown = ${markdown}, content_sha256 = ${contentSha}, sent_at = now(), expires_at = ${expiresAt} where id = ${contractId}`;
    await tx`update signers set status = 'sent', sent_at = now() where contract_id = ${contractId} and id = any(${firstIds as number[]})`;
    await addEvent(tx, contractId, "sent", who, `Content SHA-256 ${contentSha}`);
    return true;
  });

// markViewed answers true the first time a signer opens their link.
export const markViewed = (s: Signer, who: Actor) =>
  s.viewed_at
    ? Promise.resolve(false)
    : sql.begin(async (tx) => {
        const [done] = await tx`update signers set viewed_at = now(), status = case when status = 'sent' then 'viewed' else status end
          where id = ${s.id} and viewed_at is null returning id`;
        if (done) await addEvent(tx, s.contract_id, "viewed", who);
        return !!done;
      });

export const linkCopied = (s: Signer, who: Actor) =>
  sql.begin(async (tx) => {
    await addEvent(tx, s.contract_id, "link_copied", who, s.email || s.name);
  });

// sign stores one signer's answers and signature. It answers every signer afterwards, or
// undefined when this signer may no longer sign (already signed, or the contract closed).
export const sign = (s: Signer, values: Answers, signature: string, kind: "drawn" | "typed", who: Actor, allSigned: (all: readonly Signer[]) => boolean) =>
  sql.begin(async (tx) => {
    const [c] = await tx<{ status: string }[]>`select status from contracts where id = ${s.contract_id} for update`;
    const [me] = await tx<{ status: string }[]>`select status from signers where id = ${s.id}`;
    if (c?.status !== "sent" || me?.status === "signed" || me?.status === "declined") return undefined;
    await tx`update signers set status = 'signed', signed_at = now(), viewed_at = coalesce(viewed_at, now()), field_values = ${sql.json(values as never)},
      signature = ${signature}, signature_kind = ${kind}, ip = ${who.ip ?? ""}, user_agent = ${(who.userAgent ?? "").slice(0, 300)} where id = ${s.id}`;
    await addEvent(tx, s.contract_id, "signed", who, `${kind === "typed" ? "Typed" : "Drawn"} signature · tapped Sign to sign electronically`);
    const all = await tx<Signer[]>`select ${signerCols} from signers where contract_id = ${s.contract_id} order by position`;
    if (allSigned(all)) {
      await tx`update contracts set status = 'signed', signed_at = now() where id = ${s.contract_id}`;
      await addEvent(tx, s.contract_id, "completed", { actor: "system" });
    }
    return all;
  });

// markTurn marks the signers whose turn has come as sent.
export const markTurn = (ids: readonly number[]) =>
  ids.length ? sql`update signers set status = 'sent', sent_at = now() where id = any(${ids as number[]}) and status = 'waiting'` : Promise.resolve();

// A decline withdraws the contract, as it does on eSignatures.
export const decline = (s: Signer, reason: string, who: Actor) =>
  sql.begin(async (tx) => {
    const [c] = await tx<{ status: string }[]>`select status from contracts where id = ${s.contract_id} for update`;
    if (c?.status !== "sent") return false;
    await tx`update signers set status = 'declined', decline_reason = ${reason}, ip = ${who.ip ?? ""}, user_agent = ${(who.userAgent ?? "").slice(0, 300)} where id = ${s.id}`;
    await tx`update contracts set status = 'withdrawn', closed_reason = 'declined' where id = ${s.contract_id}`;
    await addEvent(tx, s.contract_id, "declined", who, reason);
    return true;
  });

// close withdraws or expires a contract that is out for signing.
export const close = (contractId: string, status: "withdrawn" | "expired", reason: string, who: Actor) =>
  sql.begin(async (tx) => {
    const [c] = await tx<{ status: string }[]>`select status from contracts where id = ${contractId} for update`;
    if (c?.status !== "sent") return false;
    await tx`update contracts set status = ${status}, closed_reason = ${reason} where id = ${contractId}`;
    await addEvent(tx, contractId, status, who, reason);
    return true;
  });

export const setSigned = (contractId: string, key: string, sha: string) => sql`update contracts set signed_key = ${key}, signed_sha256 = ${sha} where id = ${contractId}`;

export const reminded = (s: Signer, who: Actor) =>
  sql.begin(async (tx) => {
    await tx`update signers set reminded_at = now() where id = ${s.id}`;
    await addEvent(tx, s.contract_id, "reminded", who, s.email);
  });

// Only drafts can be deleted; a sent contract's trail is kept.
export const deleteDraft = (contractId: string) => sql`delete from contracts where id = ${contractId} and status = 'draft'`;

export const openContracts = () => sql<Contract[]>`select ${contractCols} from contracts c where status = 'sent'`;

export const contractBySha = async (sha: string): Promise<Contract | undefined> =>
  (await sql<Contract[]>`select ${contractCols} from contracts c where signed_sha256 = ${sha} limit 1`)[0];

// ----- Email -----

export type EmailRow = Readonly<{ id: number; contract_id: string | null; kind: string; to_email: string; subject: string; html: string; text: string; status: string; error: string; created_at: Date }>;

export const queueEmail = async (e: Readonly<{ contract_id: string | null; kind: string; to: string; subject: string; html: string; text: string; status?: string }>) =>
  (await sql<{ id: number }[]>`insert into emails (contract_id, kind, to_email, subject, html, text, status)
    values (${e.contract_id}, ${e.kind}, ${e.to}, ${e.subject}, ${e.html}, ${e.text}, ${e.status ?? "pending"}) returning id`)[0].id;

export const emailById = async (id: number): Promise<EmailRow | undefined> =>
  (await sql<EmailRow[]>`select id, contract_id, kind, to_email, subject, html, text, status, error, created_at from emails where id = ${id}`)[0];

export const markEmail = (id: number, status: "sent" | "failed", error = "") =>
  sql`update emails set status = ${status}, error = ${error}, sent_at = case when ${status} = 'sent' then now() else sent_at end where id = ${id}`;

export const emailsFor = (contractId: string) =>
  sql<EmailRow[]>`select id, contract_id, kind, to_email, subject, '' as html, '' as text, status, error, created_at from emails where contract_id = ${contractId} order by id desc limit 50`;

// ----- API keys -----

export type ApiKey = Readonly<{ id: number; label: string; prefix: string; created_by: string; created_at: Date; last_used_at: Date | null }>;
const keyHash = (raw: string) => createHash("sha256").update(raw).digest("hex");

// makeKey answers the new key, which is shown once and kept only as a hash.
export const makeKey = async (label: string, by: string) => {
  const raw = `sk_${randomBytes(24).toString("base64url")}`;
  await sql`insert into api_keys (label, prefix, hash, created_by) values (${label}, ${raw.slice(0, 10)}, ${keyHash(raw)}, ${by})`;
  return raw;
};
export const apiKeys = () => sql<ApiKey[]>`select id, label, prefix, created_by, created_at, last_used_at from api_keys where revoked_at is null order by id`;
export const revokeKey = (id: number) => sql`update api_keys set revoked_at = now() where id = ${id} and revoked_at is null`;
export const keyFor = async (raw: string): Promise<ApiKey | undefined> => {
  const [k] = await sql<ApiKey[]>`update api_keys set last_used_at = now() where hash = ${keyHash(raw)} and revoked_at is null
    returning id, label, prefix, created_by, created_at, last_used_at`;
  return k;
};

// ----- Webhook deliveries -----

export type Delivery = Readonly<{ id: number; contract_id: string | null; url: string; event: string; payload: unknown; status: string; attempts: number; last_status: number | null; last_error: string; created_at: Date }>;

export const recordDelivery = async (contractId: string | null, url: string, event: string, payload: unknown, status: "pending" | "demo") =>
  (await sql<{ id: number }[]>`insert into deliveries (contract_id, url, event, payload, status) values (${contractId}, ${url}, ${event}, ${sql.json(payload as never)}, ${status}) returning id`)[0].id;

export const deliveryById = async (id: number): Promise<Delivery | undefined> =>
  (await sql<Delivery[]>`select id, contract_id, url, event, payload, status, attempts, last_status, last_error, created_at from deliveries where id = ${id}`)[0];

export const deliveryAttempt = (id: number, status: number | null, error: string) =>
  sql`update deliveries set attempts = attempts + 1, last_status = ${status}, last_error = ${error},
    status = case when ${error} = '' then 'delivered' else status end, delivered_at = case when ${error} = '' then now() else delivered_at end where id = ${id}`;

export const failDelivery = (id: number) => sql`update deliveries set status = 'failed' where id = ${id} and status = 'pending'`;

export const recentDeliveries = (limit = 20) =>
  sql<Delivery[]>`select id, contract_id, url, event, null as payload, status, attempts, last_status, last_error, created_at from deliveries order by id desc limit ${limit}`;

export const deliveriesFor = (contractId: string) =>
  sql<Delivery[]>`select id, contract_id, url, event, null as payload, status, attempts, last_status, last_error, created_at from deliveries where contract_id = ${contractId} order by id desc limit 50`;

export const listAll = (statuses: readonly ContractStatus[], limit: number) =>
  sql<Contract[]>`select ${contractCols} from contracts c where status = any(${statuses as ContractStatus[]}) order by created_at desc limit ${limit}`;
