//purity:shell
import { sql } from "./db.js";
import { putFile, signedKey } from "./files.js";
import { genesis, sha256 } from "./model.js";
import { contractPdf } from "./pdf.js";
import { SAMPLES, sampleByKey } from "./samples.js";
import { ago, contractRow, emailedStep, james, mia, sam, sarah, signedStep, signerRows, trail, viewedStep, sampleOwner, type ContractSeed, type SignerSeed, type Step } from "./samplecontracts.js";
import * as store from "./store.js";
import { baseUrl, log } from "./whisk.js";

const addTrail = async (contractId: string, steps: readonly Step[]) => {
  for (const e of trail(contractId, genesis(contractId), steps))
    await sql`insert into events (contract_id, at, action, actor, ip, user_agent, detail, prev_hash, hash)
      values (${contractId}, ${e.at}, ${e.action}, ${e.actor}, ${e.ip}, ${e.user_agent}, ${e.detail}, ${e.prev_hash}, ${e.hash})`;
};

const contract = async (id: string, o: ContractSeed, people: readonly SignerSeed[]) => {
  const row = contractRow(id, o);
  await sql`insert into contracts ${sql({ ...row, placeholders: sql.json(row.placeholders as never) })}`;
  await sql`insert into signers ${sql(signerRows(id, o, people).map((r) => ({ ...r, field_values: sql.json(r.field_values as never) })))}`;
  return id;
};

type Ids = Readonly<{ templates: readonly string[]; nda: string; work: string; offer: string }>;

const addSamples = async (ownerId: string, fresh: Ids) => {
  const s = await store.settings();
  const now = new Date();
  const owner = sampleOwner(ownerId);

  const ids = Object.fromEntries(
    await Promise.all(
      SAMPLES.map(async (x, n) => [x.key, await store.saveTemplate(fresh.templates[n], x.title, x.markdown, ownerId)] as const),
    ),
  );

  const ndaValues = { business_name: sarah.company, counterparty: james.company, purpose: "talking about a new brand and website for Mitchell Studio" };
  const nda = await contract(
    fresh.nda,
    { templateId: ids.nda, title: "Mutual NDA: Bluebird Design", template: sampleByKey("nda")!.markdown, values: ndaValues, status: "signed", message: "Hi James, here's the NDA we talked about so we can share the brief. Thanks!", owner, created: ago(now, 76), sent: ago(now, 75), signed: ago(now, 50) },
    [
      { p: sarah, status: "signed", sent: ago(now, 75), viewed: ago(now, 50.2), signed: ago(now, 50), values: { job_title: "Owner" } },
      { p: james, status: "signed", sent: ago(now, 75), viewed: ago(now, 53), signed: ago(now, 52), values: { job_title: "Founder" } },
    ],
  );
  await addTrail(nda, [
    { at: ago(now, 76), action: "created", actor: sarah.email, ip: sarah.ip, ua: sarah.ua },
    { at: ago(now, 75), action: "sent", actor: sarah.email, ip: sarah.ip, ua: sarah.ua },
    emailedStep(sarah, ago(now, 75)),
    emailedStep(james, ago(now, 75)),
    viewedStep(james, ago(now, 53)),
    signedStep(james, ago(now, 52)),
    viewedStep(sarah, ago(now, 50.2)),
    signedStep(sarah, ago(now, 50)),
    { at: ago(now, 50), action: "completed", actor: "system" },
  ]);
  const signed = (await store.contractById(nda))!;
  const [signers, events] = await Promise.all([store.signers(nda), store.events(nda)]);
  const bytes = await contractPdf({ contract: signed, signers, events, settings: s, verifyUrl: `${baseUrl()}/verify` });
  await putFile(signedKey(nda), bytes);
  await store.setSigned(nda, signedKey(nda), sha256(bytes));

  const work = await contract(
    fresh.work,
    {
      templateId: ids.contractor,
      title: "Contractor agreement: Sam Patel",
      template: sampleByKey("contractor")!.markdown,
      values: { business_name: sarah.company, contractor: sam.name, services: "Rebuild the Mitchell Studio website: design, build and launch.", rate: "$95 an hour", start_date: "November 1, 2026" },
      status: "sent",
      inOrder: true,
      message: "Sam, here's the agreement for the website rebuild. Any questions, give me a call.",
      owner,
      created: ago(now, 27),
      sent: ago(now, 26),
      expires: new Date(now.getTime() + 29 * 86_400_000),
    },
    [
      { p: sarah, status: "signed", sent: ago(now, 26), viewed: ago(now, 25.6), signed: ago(now, 25.5) },
      { p: sam, status: "viewed", sent: ago(now, 25.5), viewed: ago(now, 3) },
    ],
  );
  await addTrail(work, [
    { at: ago(now, 27), action: "created", actor: sarah.email, ip: sarah.ip, ua: sarah.ua },
    { at: ago(now, 26), action: "sent", actor: sarah.email, ip: sarah.ip, ua: sarah.ua },
    emailedStep(sarah, ago(now, 26)),
    viewedStep(sarah, ago(now, 25.6)),
    signedStep(sarah, ago(now, 25.5)),
    emailedStep(sam, ago(now, 25.5)),
    viewedStep(sam, ago(now, 3)),
  ]);

  const offer = await contract(
    fresh.offer,
    {
      templateId: ids.offer,
      title: "Offer letter: Mia Thompson",
      template: sampleByKey("offer")!.markdown,
      values: { business_name: sarah.company, candidate: mia.name, role: "Product designer", salary: "$92,000", start_date: "November 17, 2026", manager: sarah.name },
      status: "draft",
      inOrder: true,
      owner,
      created: ago(now, 1),
    },
    [
      { p: sarah, status: "waiting" },
      { p: mia, status: "waiting" },
    ],
  );
  await addTrail(offer, [{ at: ago(now, 1), action: "created", actor: sarah.email }]);
  log.info("added the sample contracts");
};

export const seed = async (ownerId = "sample") => {
  const fresh: Ids = { templates: SAMPLES.map(() => store.newTemplateId()), nda: store.newContractId(), work: store.newContractId(), offer: store.newContractId() };
  try {
    await addSamples(ownerId, fresh);
  } catch (err) {
    await sql`delete from contracts where id = any(${[fresh.nda, fresh.work, fresh.offer]})`;
    await sql`delete from templates where id = any(${fresh.templates as string[]})`;
    throw err;
  }
};

export const seedOnce = async () => {
  const [claimed] = await sql`update settings set seeded = true where id = 1 and not seeded returning id`;
  if (!claimed) return;
  try {
    await seed();
  } catch (err) {
    log.error({ err: String(err), stack: (err as Error).stack }, "could not add the sample contracts");
    await sql`update settings set seeded = false where id = 1`;
  }
};
