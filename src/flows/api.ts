import { asDraft, expiryHours, jsonObject, keyActorName, keyOwner, keyShaped, listedStatuses, pageSize, sentMarkdown, STATUSES, templateJson, unknownStatus } from "../apijson.js";
import { templateProblems } from "../contract.js";
import { contractIdFrom } from "../http.js";
import { clean, keyFrom, readContractInput, type Contract, type ContractInput, type Result, type Signer, type Template } from "../model.js";
import { chaseable, isDraft, isSent, signerOf } from "../rows.js";
import { contractJson, type Owner } from "../rules.js";
import type * as store from "../store.js";
import { json, jsonRefusal, type Answer } from "./answer.js";

type Stored =
  | "contractById"
  | "deleteDraft"
  | "deleteTemplate"
  | "keyFor"
  | "listAll"
  | "newContractId"
  | "newTemplateId"
  | "saveTemplate"
  | "settings"
  | "signerById"
  | "signers"
  | "templateById"
  | "templates";

export type ApiIo = Pick<typeof store, Stored> & {
  saveContract: (
    id: string,
    template: Readonly<{ id: string | null; markdown: string }>,
    given: ContractInput,
    o: Readonly<{ owner: Owner; source: "dashboard" | "api"; send: boolean; who: store.Actor }>,
  ) => Promise<Result<Contract>>;
  sendContract: (draft: Contract, expiresInHours: number | null, who: store.Actor) => Promise<Result<Contract>>;
  resend: (c: Contract, r: Signer, who: store.Actor) => Promise<unknown>;
  withdraw: (c: Contract, reason: string, who: store.Actor) => Promise<unknown>;
  all: <T>(items: readonly Promise<T>[]) => Promise<T[]>;
  baseUrl: () => string;
  now: () => Date;
};

type Body = () => Promise<unknown>;

export const authed = (io: Pick<ApiIo, "keyFor">, authorization: string | undefined, token: string | undefined): Promise<store.ApiKey | undefined> => {
  const usable = keyShaped(keyFrom(authorization, token).trim());
  return usable ? io.keyFor(usable) : Promise.resolve(undefined);
};

export const unauthorized = () => jsonRefusal(401, "UNAUTHORIZED", "Missing or unknown API key.", "Make a key under Settings, API, and send it as Authorization: Bearer <key>.");

export const keyActor = (k: store.ApiKey, ip: string, userAgent: string): store.Actor => ({ actor: keyActorName(k), ip, userAgent });

const noContract = () => jsonRefusal(404, "CONTRACT_NOT_FOUND", "No contract has that id.", "Use the id from POST /api/v1/contracts or GET /api/v1/contracts.");
const noTemplate = () => jsonRefusal(404, "TEMPLATE_NOT_FOUND", "No template has that id.", "List templates with GET /api/v1/templates.");
const queued = (data?: object, status?: 200 | 201) => json({ status: "queued", ...(data ? { data } : {}) }, status);
const invalidContract = (errors: readonly string[], fix: string) => jsonRefusal(422, "INVALID_CONTRACT", errors.join(" "), fix, { problems: errors });

const contractOut = (io: ApiIo, k: Contract) => io.settings().then((s) => io.signers(k.id).then((signers) => contractJson(io.baseUrl(), s, k, signers, io.now())));
const contractAnswer = (io: ApiIo, k: Contract, status?: 201) => contractOut(io, k).then((contract) => queued({ contract }, status));

export const listTemplates = (io: ApiIo): Promise<Answer> => io.templates().then((list) => json({ data: list.map((t) => templateJson(t, false)) }));

const onTemplate = (io: ApiIo, id: string, act: (t: Template) => Promise<Answer>): Promise<Answer> =>
  io.templateById(id).then((t) => (t ? act(t) : noTemplate()));

export const showTemplate = (io: ApiIo, id: string) => onTemplate(io, id, (t) => Promise.resolve(json({ data: templateJson(t, true) })));

export const writeTemplate = (io: ApiIo, key: store.ApiKey, body: Body, existing?: Template): Promise<Answer> =>
  body().then((sent) => {
    const b = jsonObject(sent);
    const title = clean(b.title ?? existing?.title, 200);
    const markdown = sentMarkdown(b.markdown, existing?.markdown);
    const problems = templateProblems(title, markdown);
    if (problems.length) return jsonRefusal(422, "INVALID_TEMPLATE", problems.join(" "), "Fix the template and send it again.", { problems });
    return io
      .saveTemplate(existing?.id ?? io.newTemplateId(), title, markdown, existing?.created_by ?? keyOwner(key).id)
      .then((id) => io.templateById(id))
      .then((saved) => queued(templateJson(saved!, true), existing ? 200 : 201));
  });

export const changeTemplate = (io: ApiIo, id: string, key: store.ApiKey, body: Body) => onTemplate(io, id, (t) => writeTemplate(io, key, body, t));

export const removeTemplate = (io: ApiIo, id: string) => onTemplate(io, id, (t) => io.deleteTemplate(t.id).then(() => queued()));

export const listContracts = (io: ApiIo, status: string | undefined, limit: string | undefined): Promise<Answer> => {
  if (unknownStatus(status)) return Promise.resolve(jsonRefusal(400, "BAD_STATUS", `status must be one of ${STATUSES.join(", ")}.`, "Leave status out to list every contract."));
  const size = pageSize(limit);
  return io
    .listAll(listedStatuses(status), size)
    .then((list) => io.all(list.map((k) => contractOut(io, k))))
    .then((data) => json({ data }));
};

export const createContract = (io: ApiIo, key: store.ApiKey, body: Body, from: store.Actor): Promise<Answer> =>
  body().then((sent) => {
    const b = jsonObject(sent);
    return io.templateById(clean(b.template_id, 40)).then((t) => {
      if (!t) return jsonRefusal(422, "TEMPLATE_NOT_FOUND", "template_id doesn't name a template.", "List templates with GET /api/v1/templates, or make one with POST /api/v1/templates.");
      const draft = asDraft(b.save_as_draft);
      const input = readContractInput(b, t.title);
      const how = { owner: keyOwner(key), source: "api" as const, send: !draft, who: from };
      return io
        .saveContract(io.newContractId(), { id: t.id, markdown: t.markdown }, input, how)
        .then((result) => (result.ok ? contractAnswer(io, result.value, 201) : invalidContract(result.errors, "Fix these and send the request again.")));
    });
  });

const onContract = (io: ApiIo, id: string | undefined, act: (k: Contract) => Promise<Answer>): Promise<Answer> => {
  const known = contractIdFrom(id, true);
  return (known ? io.contractById(known) : Promise.resolve(undefined)).then((k) => (k ? act(k) : noContract()));
};

export const showContract = (io: ApiIo, id: string | undefined) => onContract(io, id, (k) => contractOut(io, k).then((data) => json({ data })));

export const sendDraft = (io: ApiIo, id: string | undefined, body: Body, from: store.Actor) =>
  onContract(io, id, (k) => {
    if (!isDraft(k)) return Promise.resolve(jsonRefusal(409, "NOT_A_DRAFT", "This contract has already been sent.", "Only drafts can be sent."));
    return body()
      .then((sent) => io.sendContract(k, expiryHours(jsonObject(sent).expires_in_hours), from))
      .then((result) => (result.ok ? contractAnswer(io, result.value) : invalidContract(result.errors, "Fix the draft and send it again.")));
  });

export const withdrawContract = (io: ApiIo, id: string | undefined, body: Body, from: store.Actor) =>
  onContract(io, id, (k) => {
    if (!isSent(k)) return Promise.resolve(jsonRefusal(409, "NOT_OPEN", `This contract is ${k.status}, so it can't be withdrawn.`, "Only contracts waiting for signatures can be withdrawn."));
    return body()
      .then((sent) => io.withdraw(k, clean(jsonObject(sent).reason, 500), from))
      .then(() => io.contractById(k.id))
      .then((after) => contractAnswer(io, after!));
  });

export const deleteContract = (io: ApiIo, id: string | undefined) =>
  onContract(io, id, (k) => {
    if (!isDraft(k)) return Promise.resolve(jsonRefusal(409, "NOT_A_DRAFT", "Only drafts can be deleted.", "Withdraw a sent contract instead."));
    return io.deleteDraft(k.id).then(() => queued());
  });

export const sendToSigner = (io: ApiIo, id: string | undefined, signerId: () => number, from: store.Actor) =>
  onContract(io, id, (k) =>
    io.signerById(signerId()).then((found) => {
      const r = signerOf(k, found);
      if (!r) return jsonRefusal(404, "SIGNER_NOT_FOUND", "No signer on this contract has that id.", "Use a signer id from GET /api/v1/contracts/{id}.");
      const due = chaseable(k, r);
      if (!due) return jsonRefusal(409, "NOT_THEIR_TURN", "This signer can't be sent the contract now.", "Check the signer's status with GET /api/v1/contracts/{id}.");
      return io.resend(k, due, from).then(() => queued());
    }),
  );
