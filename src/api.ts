//purity:shell
import type { Context, Hono } from "hono";
import { asDraft, expiryHours, jsonObject, keyActorName, keyOwner, keyShaped, listedStatuses, pageSize, sentMarkdown, STATUSES, templateJson, unknownStatus } from "./apijson.js";
import { templateProblems } from "./contract.js";
import { resend, saveContract, sendContract, withdraw } from "./flow.js";
import { clientIp, contractIdFrom, jsonError } from "./http.js";
import { clean, keyFrom, readContractInput, type Contract, type Template } from "./model.js";
import { chaseable, isDraft, isSent, signerOf } from "./rows.js";
import { contractJson } from "./rules.js";
import * as store from "./store.js";
import { baseUrl } from "./whisk.js";

type Key = store.ApiKey;

const authed = async (c: Context): Promise<Key | undefined> => {
  const raw = keyFrom(c.req.header("authorization"), c.req.query("token")).trim();
  const usable = keyShaped(raw);
  return usable ? store.keyFor(usable) : undefined;
};

const who = (c: Context, k: Key): store.Actor => ({ actor: keyActorName(k), ip: clientIp(c), userAgent: c.req.header("user-agent") ?? "" });

const body = async (c: Context) => jsonObject(await c.req.json().catch(() => undefined));

export const apiRoutes = (app: Hono) => {
  app.use("/api/*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    const k = await authed(c);
    if (!k) return jsonError(c, 401, "UNAUTHORIZED", "Missing or unknown API key.", "Make a key under Settings, API, and send it as Authorization: Bearer <key>.");
    c.set("key" as never, k as never);
    await next();
  });
  const at = (path: string) => [`/api/v1${path}`, `/api${path}`];
  const keyOf = (c: Context) => c.get("key" as never) as unknown as Key;

  const contractOut = async (k: Contract) => {
    const s = await store.settings();
    const signers = await store.signers(k.id);
    return contractJson(baseUrl(), s, k, signers, new Date());
  };
  const findContract = async (c: Context) => {
    const id = contractIdFrom(c.req.param("id"), true);
    return id ? store.contractById(id) : undefined;
  };
  const noContract = (c: Context) => jsonError(c, 404, "CONTRACT_NOT_FOUND", "No contract has that id.", "Use the id from POST /api/v1/contracts or GET /api/v1/contracts.");
  const noTemplate = (c: Context) => jsonError(c, 404, "TEMPLATE_NOT_FOUND", "No template has that id.", "List templates with GET /api/v1/templates.");

  app.on("GET", at("/templates"), async (c) => c.json({ data: (await store.templates()).map((t) => templateJson(t, false)) }));

  app.on("GET", at("/templates/:id"), async (c) => {
    const t = await store.templateById(c.req.param("id") ?? "");
    return t ? c.json({ data: templateJson(t, true) }) : noTemplate(c);
  });

  const writeTemplate = async (c: Context, existing?: Template) => {
    const b = await body(c);
    const title = clean(b.title ?? existing?.title, 200);
    const markdown = sentMarkdown(b.markdown, existing?.markdown);
    const problems = templateProblems(title, markdown);
    if (problems.length) return jsonError(c, 422, "INVALID_TEMPLATE", problems.join(" "), "Fix the template and send it again.", { problems });
    const id = await store.saveTemplate(existing?.id ?? store.newTemplateId(), title, markdown, existing?.created_by ?? keyOwner(keyOf(c)).id);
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

  app.on("GET", at("/contracts"), async (c) => {
    const status = c.req.query("status");
    const unknown = unknownStatus(status);
    if (unknown) return jsonError(c, 400, "BAD_STATUS", `status must be one of ${STATUSES.join(", ")}.`, "Leave status out to list every contract.");
    const limit = pageSize(c.req.query("limit"));
    const list = await store.listAll(listedStatuses(status), limit);
    return c.json({ data: await Promise.all(list.map(contractOut)) });
  });

  app.on("POST", at("/contracts"), async (c) => {
    const k = keyOf(c);
    const b = await body(c);
    const t = await store.templateById(clean(b.template_id, 40));
    if (!t) return jsonError(c, 422, "TEMPLATE_NOT_FOUND", "template_id doesn't name a template.", "List templates with GET /api/v1/templates, or make one with POST /api/v1/templates.");
    const draft = asDraft(b.save_as_draft);
    const input = readContractInput(b, t.title);
    const result = await saveContract(store.newContractId(), { id: t.id, markdown: t.markdown }, input, { owner: keyOwner(k), source: "api", send: !draft, who: who(c, k) });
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
    const draft = isDraft(k);
    if (!draft) return jsonError(c, 409, "NOT_A_DRAFT", "This contract has already been sent.", "Only drafts can be sent.");
    const b = await body(c);
    const result = await sendContract(k, expiryHours(b.expires_in_hours), who(c, keyOf(c)));
    if (!result.ok) return jsonError(c, 422, "INVALID_CONTRACT", result.errors.join(" "), "Fix the draft and send it again.", { problems: result.errors });
    return c.json({ status: "queued", data: { contract: await contractOut(result.value) } });
  });

  app.on("POST", at("/contracts/:id/withdraw"), async (c) => {
    const k = await findContract(c);
    if (!k) return noContract(c);
    const open = isSent(k);
    if (!open) return jsonError(c, 409, "NOT_OPEN", `This contract is ${k.status}, so it can't be withdrawn.`, "Only contracts waiting for signatures can be withdrawn.");
    await withdraw(k, clean((await body(c)).reason, 500), who(c, keyOf(c)));
    return c.json({ status: "queued", data: { contract: await contractOut((await store.contractById(k.id))!) } });
  });

  app.on("POST", at("/contracts/:id/delete"), async (c) => {
    const k = await findContract(c);
    if (!k) return noContract(c);
    const draft = isDraft(k);
    if (!draft) return jsonError(c, 409, "NOT_A_DRAFT", "Only drafts can be deleted.", "Withdraw a sent contract instead.");
    await store.deleteDraft(k.id);
    return c.json({ status: "queued" });
  });

  app.on("POST", at("/contracts/:id/signers/:sid/send_contract"), async (c) => {
    const k = await findContract(c);
    if (!k) return noContract(c);
    const r = signerOf(k, await store.signerById(Number(c.req.param("sid")) || 0));
    if (!r) return jsonError(c, 404, "SIGNER_NOT_FOUND", "No signer on this contract has that id.", "Use a signer id from GET /api/v1/contracts/{id}.");
    const due = chaseable(k, r);
    if (!due) return jsonError(c, 409, "NOT_THEIR_TURN", "This signer can't be sent the contract now.", "Check the signer's status with GET /api/v1/contracts/{id}.");
    await resend(k, due, who(c, keyOf(c)));
    return c.json({ status: "queued" });
  });

  app.all("/api/*", (c) => jsonError(c, 404, "NOT_FOUND", "No such API endpoint.", "See the API section of the README."));
};
