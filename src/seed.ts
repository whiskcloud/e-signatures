// Sample data, so a new install (and the demo) is never empty: the three sample templates, a
// mutual NDA signed by both with its signed PDF, a contractor agreement waiting on its second
// signer, and a draft offer letter. The people are made up and their addresses are on
// example.com, which never receives mail; the samples never send reminders.
import { sql } from "./db.js";
import { fillPlaceholders, type Fill } from "./contract.js";
import { putFile, signedKey } from "./files.js";
import { eventHash, genesis, sha256 } from "./model.js";
import { contractPdf } from "./pdf.js";
import { SAMPLES, sampleByKey } from "./samples.js";
import { signaturePng } from "./sigpng.js";
import * as store from "./store.js";
import { baseUrl, log } from "./whisk.js";

type Person = Readonly<{ name: string; email: string; company: string; ip?: string; ua?: string }>;
const sarah: Person = { name: "Sarah Mitchell", email: "sarah@mitchell.example.com", company: "Mitchell Studio", ip: "203.0.113.24", ua: "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15" };
const james: Person = { name: "James Carter", email: "james@bluebird.example.com", company: "Bluebird Design", ip: "198.51.100.7", ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1" };
const sam: Person = { name: "Sam Patel", email: "sam@patel.example.com", company: "", ip: "192.0.2.55", ua: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Mobile Safari/537.36" };
const mia: Person = { name: "Mia Thompson", email: "mia@thompson.example.com", company: "" };

const ago = (now: Date, hours: number) => new Date(now.getTime() - hours * 3_600_000);
// Samples never remind anyone: their last reminder is set far in the future.
const NEVER = new Date("2100-01-01T00:00:00Z");

type Step = Readonly<{ at: Date; action: string; actor: string; ip?: string; ua?: string; detail?: string }>;

// trail writes a contract's events with their hash chain, at the times given.
const trail = (contractId: string, steps: readonly Step[]) =>
  steps.reduce(async (prevP, s) => {
    const prev = await prevP;
    const facts = { contract_id: contractId, at: s.at, action: s.action, actor: s.actor, ip: s.ip ?? "", user_agent: s.ua ?? "", detail: s.detail ?? "" };
    const hash = eventHash(prev, facts);
    await sql`insert into events (contract_id, at, action, actor, ip, user_agent, detail, prev_hash, hash)
      values (${contractId}, ${s.at}, ${s.action}, ${s.actor}, ${facts.ip}, ${facts.user_agent}, ${facts.detail}, ${prev}, ${hash})`;
    return hash;
  }, Promise.resolve(genesis(contractId)));

type SignerSeed = Readonly<{ p: Person; status: string; sent?: Date; viewed?: Date; signed?: Date; values?: Readonly<Record<string, string>> }>;

const fills = (o: Readonly<Record<string, string>>): Record<string, Fill> => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { text: v }]));

type Owner = Readonly<{ id: string; name: string; email: string }>;

// contract writes one contract and its signers as they would be at this point in its life.
const contract = async (
  o: Readonly<{ templateId: string; title: string; template: string; values: Readonly<Record<string, string>>; status: string; inOrder?: boolean; message?: string; owner: Owner; created: Date; sent?: Date; signed?: Date; expires?: Date }>,
  people: readonly SignerSeed[],
  track: (id: string) => void,
) => {
  const id = store.newContractId();
  track(id);
  const draft = o.status === "draft";
  const markdown = draft ? o.template : fillPlaceholders(o.template, fills(o.values));
  await sql`insert into contracts ${sql({
    id,
    template_id: o.templateId,
    title: o.title,
    markdown,
    content_sha256: draft ? "" : sha256(markdown),
    placeholders: sql.json(fills(o.values) as never),
    status: o.status,
    in_order: o.inOrder ?? false,
    message: o.message ?? "",
    owner_id: o.owner.id,
    owner_name: o.owner.name,
    owner_email: o.owner.email,
    created_at: o.created,
    sent_at: o.sent ?? null,
    signed_at: o.signed ?? null,
    expires_at: o.expires ?? null,
  })}`;
  await sql`insert into signers ${sql(
    people.map((x, i) => ({
      contract_id: id,
      position: i + 1,
      name: x.p.name,
      email: x.p.email,
      company_name: x.p.company,
      status: x.status,
      field_values: sql.json((x.values ?? {}) as never),
      signature: x.signed ? signaturePng(x.p.name) : "",
      signature_kind: x.signed ? "drawn" : "",
      sent_at: x.sent ?? null,
      viewed_at: x.viewed ?? null,
      signed_at: x.signed ?? null,
      reminded_at: draft ? null : NEVER,
      ip: x.signed ? x.p.ip ?? "" : "",
      user_agent: x.signed ? x.p.ua ?? "" : "",
    })),
  )}`;
  return id;
};

const signedStep = (p: Person, at: Date): Step => ({ at, action: "signed", actor: p.email, ip: p.ip, ua: p.ua, detail: "Drawn signature · tapped Sign to sign electronically" });
const viewedStep = (p: Person, at: Date): Step => ({ at, action: "viewed", actor: p.email, ip: p.ip, ua: p.ua });
const emailedStep = (to: Person, at: Date): Step => ({ at, action: "emailed", actor: "system", detail: `Signing request to ${to.email}` });

const addSamples = async (ownerId: string, track: (id: string) => void, trackTemplate: (id: string) => void) => {
  const s = await store.settings();
  const now = new Date();
  const owner: Owner = { id: ownerId, name: sarah.name, email: ownerId === "sample" ? "" : sarah.email };

  const ids = Object.fromEntries(
    await Promise.all(
      SAMPLES.map(async (x) => {
        const id = store.newTemplateId();
        trackTemplate(id);
        return [x.key, await store.saveTemplate(id, x.title, x.markdown, ownerId)] as const;
      }),
    ),
  );

  // 1. A mutual NDA, signed by both and finished.
  const ndaValues = { business_name: sarah.company, counterparty: james.company, purpose: "talking about a new brand and website for Mitchell Studio" };
  const nda = await contract(
    { templateId: ids.nda, title: "Mutual NDA: Bluebird Design", template: sampleByKey("nda")!.markdown, values: ndaValues, status: "signed", message: "Hi James, here's the NDA we talked about so we can share the brief. Thanks!", owner, created: ago(now, 76), sent: ago(now, 75), signed: ago(now, 50) },
    [
      { p: sarah, status: "signed", sent: ago(now, 75), viewed: ago(now, 50.2), signed: ago(now, 50), values: { job_title: "Owner" } },
      { p: james, status: "signed", sent: ago(now, 75), viewed: ago(now, 53), signed: ago(now, 52), values: { job_title: "Founder" } },
    ],
    track,
  );
  await trail(nda, [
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

  // 2. A contractor agreement, in order: the client has signed, the contractor has opened it.
  const work = await contract(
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
    track,
  );
  await trail(work, [
    { at: ago(now, 27), action: "created", actor: sarah.email, ip: sarah.ip, ua: sarah.ua },
    { at: ago(now, 26), action: "sent", actor: sarah.email, ip: sarah.ip, ua: sarah.ua },
    emailedStep(sarah, ago(now, 26)),
    viewedStep(sarah, ago(now, 25.6)),
    signedStep(sarah, ago(now, 25.5)),
    emailedStep(sam, ago(now, 25.5)),
    viewedStep(sam, ago(now, 3)),
  ]);

  // 3. A draft offer letter, ready to check and send.
  const offer = await contract(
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
    track,
  );
  await trail(offer, [{ at: ago(now, 1), action: "created", actor: sarah.email }]);
  log.info("added the sample contracts");
};

// seed adds the samples. If any step fails, the rows it made are removed again, by id, so a
// retry starts clean.
export const seed = async (ownerId = "sample") => {
  const made: string[] = [];
  const templates: string[] = [];
  try {
    await addSamples(ownerId, (id) => void made.push(id), (id) => void templates.push(id));
  } catch (err) {
    if (made.length) await sql`delete from contracts where id = any(${made})`;
    if (templates.length) await sql`delete from templates where id = any(${templates})`;
    throw err;
  }
};

// seedOnce adds the samples the first time anyone opens a new install. Claiming the flag first
// means two requests at once seed only once; a failure lets the next request try again.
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
