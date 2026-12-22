import { inputFrom, ownerOf, savedAs, tabFrom, valuesFrom, valuesOfDraft, wantsSending, type Form } from "../composeform.js";
import { text } from "../http.js";
import { canChange, isStaff, type Identity } from "../identity.js";
import { signingLink } from "../links.js";
import { verifyChain, type Contract, type ContractInput, type Result, type Signer, type Template } from "../model.js";
import { chaseable, isDraft, signerOf } from "../rows.js";
import type { Owner } from "../rules.js";
import type * as store from "../store.js";
import { compose, detail, home, landing, message, pickTemplate, type ComposeValues } from "../views/pages.js";
import { json, notFound, page, to, type Answer } from "./answer.js";

type Stored =
  | "contractById"
  | "deliveriesFor"
  | "deleteDraft"
  | "emailsFor"
  | "events"
  | "linkCopied"
  | "listContracts"
  | "newContractId"
  | "settings"
  | "signerById"
  | "signers"
  | "statusCounts"
  | "templateById"
  | "templates";

export type ContractsIo = Pick<typeof store, Stored> & {
  demo: boolean;
  seedOnce: () => Promise<unknown>;
  homeLists: (tab: Parameters<typeof store.listContracts>[0], q: string) => Promise<[store.ContractRow[], Readonly<Record<string, number>>, readonly Template[]]>;
  settingsAndSigners: (contractId: string) => Promise<[store.Settings, readonly Signer[]]>;
  history: (contractId: string) => Promise<[readonly store.EventRow[], readonly store.EmailRow[], readonly store.Delivery[]]>;
  saveContract: (
    id: string,
    template: Readonly<{ id: string | null; markdown: string }>,
    given: ContractInput,
    o: Readonly<{ owner: Owner; source: "dashboard" | "api"; send: boolean; who: store.Actor }>,
  ) => Promise<Result<Contract>>;
  resend: (c: Contract, r: Signer, who: store.Actor) => Promise<unknown>;
  withdraw: (c: Contract, reason: string, who: store.Actor) => Promise<unknown>;
  baseUrl: () => string;
};

type Query = (name: string) => string | undefined;
type Composed = Pick<Template, "id" | "title" | "markdown">;

export const homeAnswer = (io: ContractsIo, id: Identity, p: { query: Query; flash: string | undefined }): Promise<Answer> => {
  if (!isStaff(id)) return Promise.resolve(io.demo ? page("Sign", landing(), { kind: "public" }) : to("/.whisk/login?return=/", 302));
  return io.seedOnce().then(() => {
    const tab = tabFrom(p.query("tab"));
    const q = text(p.query("q"), 100);
    return io.homeLists(tab, q).then(([rows, counts, templates]) =>
      io.settings().then((s) => page("Contracts", home(s, { rows, tab, q, counts, templates: templates.length, flash: p.flash }), { nav: "contracts" })),
    );
  });
};

export const composeAnswer = (
  io: Pick<ContractsIo, "settings">,
  t: Composed,
  values: ComposeValues,
  o: { flash: string | undefined; draftId?: string; errors?: readonly string[]; status?: 400 },
): Promise<Answer> =>
  io.settings().then((s) =>
    page(
      o.draftId ? "Draft" : "New contract",
      compose(s, { template: t, values, action: o.draftId ? `/c/${o.draftId}` : `/new?template=${t.id}`, draftId: o.draftId, errors: o.errors, flash: o.flash }),
      { nav: "contracts", scripts: ["preview"], status: o.status },
    ),
  );

export const newContract = (io: ContractsIo, id: Identity, p: { templateId: string | undefined; flash: string | undefined }): Promise<Answer> => {
  if (!isStaff(id)) return Promise.resolve(notFound(id));
  const tid = p.templateId;
  if (!tid) return io.templates().then((list) => page("New contract", pickTemplate(list), { nav: "contracts" }));
  return io.templateById(tid).then((t) => {
    if (!t) return notFound(id, "template");
    return io
      .settings()
      .then((s) => composeAnswer(io, t, { title: t.title, signers: [], inOrder: false, placeholders: { business_name: s.business_name }, message: "" }, { flash: p.flash }));
  });
};

type Submitted = { id: Identity; form: () => Promise<unknown>; from: store.Actor; flash: string | undefined };

export const submit = (io: ContractsIo, t: Composed, templateId: string | null, p: Submitted & { draftId?: string }): Promise<Answer> =>
  p.form().then((raw) => {
    const form = raw as Form;
    const values = valuesFrom(form);
    const sending = wantsSending(form);
    const contractId = p.draftId ?? io.newContractId();
    const how = { owner: ownerOf(p.id), source: "dashboard" as const, send: sending, who: p.from };
    return io.saveContract(contractId, { id: templateId, markdown: t.markdown }, inputFrom(values, t.title), how).then((result) => {
      if (!result.ok) return composeAnswer(io, t, values, { flash: p.flash, draftId: p.draftId, errors: result.errors, status: 400 });
      return to(`/c/${contractId}?ok=${savedAs(sending)}`);
    });
  });

export const createContract = (io: ContractsIo, templateId: string, p: Submitted): Promise<Answer> => {
  if (!isStaff(p.id)) return Promise.resolve(notFound(p.id));
  return io.templateById(templateId).then((t) => (t ? submit(io, t, t.id, p) : notFound(p.id, "template")));
};

const composedFrom = (k: Contract): Composed => ({ id: k.template_id ?? "", title: k.title, markdown: k.markdown });

export const showContract = (io: ContractsIo, k: Contract, p: { id: Identity; flash: string | undefined }): Promise<Answer> =>
  io.settingsAndSigners(k.id).then(([s, signers]) => {
    if (isDraft(k)) return composeAnswer(io, composedFrom(k), valuesOfDraft(k, signers), { flash: p.flash, draftId: k.id });
    return io.history(k.id).then(([events, emails, deliveries]) => {
      const links = Object.fromEntries(signers.map((r) => [r.id, signingLink(io.baseUrl(), s.secret, r.id)]));
      const chainOk = verifyChain(k.id, events) === -1;
      const body = detail(s, { c: k, signers, events, emails, deliveries, chainOk, canChange: canChange(p.id, k.owner_id), links, flash: p.flash, demo: io.demo });
      return page(k.title, body, { nav: "contracts" });
    });
  });

export const ownerRefusal = (id: Identity, k: Contract): Answer | undefined =>
  canChange(id, k.owner_id)
    ? undefined
    : page("Not allowed", message("You can't change this contract", "Only the person who sent it, or an owner or admin, can."), { status: 403 });

export const saveOwnDraft = (io: ContractsIo, k: Contract, p: Submitted): Promise<Answer> => {
  if (!isDraft(k)) return Promise.resolve(to(`/c/${k.id}`));
  return submit(io, composedFrom(k), k.template_id, { ...p, draftId: k.id });
};

export const deleteOwnDraft = (io: ContractsIo, k: Contract): Promise<Answer> => io.deleteDraft(k.id).then(() => to("/?ok=deleted"));

export const withdrawOwn = (io: ContractsIo, k: Contract, from: store.Actor): Promise<Answer> => io.withdraw(k, "", from).then(() => to(`/c/${k.id}?ok=withdrawn`));

export const remindSigner = (io: ContractsIo, k: Contract, signerId: number, from: store.Actor): Promise<Answer> =>
  io
    .signerById(signerId)
    .then((r) => {
      const due = chaseable(k, r);
      return due ? io.resend(k, due, from) : undefined;
    })
    .then(() => to(`/c/${k.id}?ok=reminded`));

export const copyLink = (io: ContractsIo, k: Contract | undefined, signerId: () => number, from: store.Actor): Promise<Answer> => {
  if (!k) return Promise.resolve(json({ error: { code: "NOT_FOUND", message: "No such contract.", fix: "Reload the page." } }, 404));
  return io
    .signerById(signerId())
    .then((found) => {
      const r = signerOf(k, found);
      return r ? io.linkCopied(r, from) : undefined;
    })
    .then(() => json({ ok: true }));
};
