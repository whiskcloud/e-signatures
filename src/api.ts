// The API, JSON under /api/v1, shaped like eSignatures.com's v1 so code written for it works here
// with a new base URL (/api answers too). Authenticate with an API key from Settings as a Bearer
// token; HTTP Basic with the key as the username and ?token= also work, as on eSignatures.com.
// Every error is {error: {code, message, fix}}.
import type { Context, Hono } from "hono";
import { parseContract, placeholderKeys, WHO_LABEL } from "./contract.js";
import { contractJson, resend, saveContract, sendContract, withdraw } from "./flow.js";
import { clean, isEmail, keyFrom, readContractInput, type Contract, type ContractStatus, type Template } from "./model.js";
import { templateProblems } from "./routes/templates.js";
import * as store from "./store.js";
import { clientIp, jsonError } from "./web.js";

type Key = store.ApiKey;

const authed = async (c: Context): Promise<Key | undefined> => {
  const raw = keyFrom(c.req.header("authorization"), c.req.query("token")).trim();
  return /^sk_[A-Za-z0-9_-]{20,}$/.test(raw) ? store.keyFor(raw) : undefined;
};

const who = (c: Context, k: Key): store.Actor => ({ actor: `API key "${k.label}"`, ip: clientIp(c), userAgent: c.req.header("user-agent") ?? "" });
const owner = (k: Key) => ({ id: `key:${k.id}`, name: k.label, email: isEmail(k.created_by) ? k.created_by : "" });

const body = async (c: Context): Promise<Record<string, unknown>> => {
  const b = await c.req.json().catch(() => undefined);
  return b && typeof b === "object" && !Array.isArray(b) ? (b as Record<string, unknown>) : {};
};

const templateJson = (t: Template, full: boolean) => {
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

const STATUSES: readonly ContractStatus[] = ["draft", "sent", "signed", "withdrawn", "expired"];

export const apiRoutes = (app: Hono) => {
  // Every /api request needs a key. Nothing under /api is cached.
  app.use("/api/*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    const k = await authed(c);
    if (!k) return jsonError(c, 401, "UNAUTHORIZED", "Missing or unknown API key.", "Make a key under Settings, API, and send it as Authorization: Bearer <key>.");
    c.set("key" as never, k as never);
    await next();
  });
  // Every endpoint answers under /api/v1 and, for code written for eSignatures.com, under /api.
  const at = (path: string) => [`/api/v1${path}`, `/api${path}`];
  const keyOf = (c: Context) => c.get("key" as never) as unknown as Key;

  const contractOut = async (k: Contract) => contractJson(await store.settings(), k, await store.signers(k.id));
  const findContract = async (c: Context) => {
    const id = c.req.param("id") ?? "";
    return /^c[a-z0-9]{12}$/.test(id) ? store.contractById(id) : undefined;
  };
  const noContract = (c: Context) => jsonError(c, 404, "CONTRACT_NOT_FOUND", "No contract has that id.", "Use the id from POST /api/v1/contracts or GET /api/v1/contracts.");
  const noTemplate = (c: Context) => jsonError(c, 404, "TEMPLATE_NOT_FOUND", "No template has that id.", "List templates with GET /api/v1/templates.");

  // ----- Templates -----

  app.on("GET", at("/templates"), async (c) => c.json({ data: (await store.templates()).map((t) => templateJson(t, false)) }));

  app.on("GET", at("/templates/:id"), async (c) => {
    const t = await store.templateById(c.req.param("id") ?? "");
    return t ? c.json({ data: templateJson(t, true) }) : noTemplate(c);
  });

  const writeTemplate = async (c: Context, existing?: Template) => {
    const b = await body(c);
    const title = clean(b.title ?? existing?.title, 200);
    const markdown = typeof b.markdown === "string" ? b.markdown.replace(/\r\n?/g, "\n").slice(0, 100_000) : existing?.markdown ?? "";
    const problems = templateProblems(title, markdown);
    if (problems.length) return jsonError(c, 422, "INVALID_TEMPLATE", problems.join(" "), "Fix the template and send it again.", { problems });
    const id = await store.saveTemplate(existing?.id ?? store.newTemplateId(), title, markdown, existing?.created_by ?? owner(keyOf(c)).id);
    return c.json({ status: "queued", data: templateJson((await store.templateById(id))!, true) }, existing ? 200 : 201);
  };

  app.on("POST", at("/templates"), (c) => writeTemplate(c));
  app.on("POST", at("/templates/:id"), async (c) => {
    const t = await store.templateById(c.req.param("id") ?? "");
    return t ? writeTemplate(c, t) : noTemplate(c);
  });
  app.on("POST", at("/templates/:id/delete"), async (c) => {
    const t = await store.templateById(c.req.param("id") ?? "");
    if (!t) return noTemplate(c);
    await store.deleteTemplate(t.id);
    return c.json({ status: "queued" });
  });

  // ----- Contracts -----

  app.on("GET", at("/contracts"), async (c) => {
    const status = c.req.query("status");
    if (status && !STATUSES.includes(status as ContractStatus)) return jsonError(c, 400, "BAD_STATUS", `status must be one of ${STATUSES.join(", ")}.`, "Leave status out to list every contract.");
    const limit = Math.min(100, Math.max(1, Number(c.req.query("limit")) || 50));
    const list = await store.listAll(status ? [status as ContractStatus] : STATUSES, limit);
    return c.json({ data: await Promise.all(list.map(contractOut)) });
  });

  app.on("POST", at("/contracts"), async (c) => {
    const k = keyOf(c);
    const b = await body(c);
    const t = await store.templateById(clean(b.template_id, 40));
    if (!t) return jsonError(c, 422, "TEMPLATE_NOT_FOUND", "template_id doesn't name a template.", "List templates with GET /api/v1/templates, or make one with POST /api/v1/templates.");
    const draft = b.save_as_draft === "yes" || b.save_as_draft === true;
    const input = readContractInput(b, t.title);
    const result = await saveContract(store.newContractId(), { id: t.id, markdown: t.markdown }, input, { owner: owner(k), source: "api", send: !draft, who: who(c, k) });
    if (!result.ok) return jsonError(c, 422, "INVALID_CONTRACT", result.errors.join(" "), "Fix these and send the request again.", { problems: result.errors });
    return c.json({ status: "queued", data: { contract: await contractOut(result.value) } }, 201);
  });

  app.on("GET", at("/contracts/:id"), async (c) => {
    const k = await findContract(c);
    return k ? c.json({ data: await contractOut(k) }) : noContract(c);
  });

  app.on("POST", at("/contracts/:id/send_draft"), async (c) => {
    const k = await findContract(c);
    if (!k) return noContract(c);
    if (k.status !== "draft") return jsonError(c, 409, "NOT_A_DRAFT", "This contract has already been sent.", "Only drafts can be sent.");
    const b = await body(c);
    const hours = Number(b.expires_in_hours);
    const result = await sendContract(k, Number.isFinite(hours) && hours > 0 ? Math.min(hours, 24 * 365) : null, who(c, keyOf(c)));
    if (!result.ok) return jsonError(c, 422, "INVALID_CONTRACT", result.errors.join(" "), "Fix the draft and send it again.", { problems: result.errors });
    return c.json({ status: "queued", data: { contract: await contractOut(result.value) } });
  });

  app.on("POST", at("/contracts/:id/withdraw"), async (c) => {
    const k = await findContract(c);
    if (!k) return noContract(c);
    if (k.status !== "sent") return jsonError(c, 409, "NOT_OPEN", `This contract is ${k.status}, so it can't be withdrawn.`, "Only contracts waiting for signatures can be withdrawn.");
    await withdraw(k, clean((await body(c)).reason, 500), who(c, keyOf(c)));
    return c.json({ status: "queued", data: { contract: await contractOut((await store.contractById(k.id))!) } });
  });

  app.on("POST", at("/contracts/:id/delete"), async (c) => {
    const k = await findContract(c);
    if (!k) return noContract(c);
    if (k.status !== "draft") return jsonError(c, 409, "NOT_A_DRAFT", "Only drafts can be deleted.", "Withdraw a sent contract instead.");
    await store.deleteDraft(k.id);
    return c.json({ status: "queued" });
  });

  // Sends the signing request again: a reminder email (when the signer gets email) and the
  // contract-reminder-sent-to-signer webhook.
  app.on("POST", at("/contracts/:id/signers/:sid/send_contract"), async (c) => {
    const k = await findContract(c);
    if (!k) return noContract(c);
    const r = await store.signerById(Number(c.req.param("sid")) || 0);
    if (r?.contract_id !== k.id) return jsonError(c, 404, "SIGNER_NOT_FOUND", "No signer on this contract has that id.", "Use a signer id from GET /api/v1/contracts/{id}.");
    if (k.status !== "sent" || (r.status !== "sent" && r.status !== "viewed")) return jsonError(c, 409, "NOT_THEIR_TURN", "This signer can't be sent the contract now.", "Check the signer's status with GET /api/v1/contracts/{id}.");
    await resend(k, r, who(c, keyOf(c)));
    return c.json({ status: "queued" });
  });

  app.all("/api/*", (c) => jsonError(c, 404, "NOT_FOUND", "No such API endpoint.", "See the API section of the README."));
};
