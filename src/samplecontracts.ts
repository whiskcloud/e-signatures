import { fillPlaceholders, type Fill } from "./contract.js";
import { sha256 } from "./model.js";
import { chainedEvent } from "./rows.js";
import { signaturePng } from "./sigpng.js";

export type Person = Readonly<{ name: string; email: string; company: string; ip?: string; ua?: string }>;
export const sarah: Person = { name: "Sarah Mitchell", email: "sarah@mitchell.example.com", company: "Mitchell Studio", ip: "203.0.113.24", ua: "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15" };
export const james: Person = { name: "James Carter", email: "james@bluebird.example.com", company: "Bluebird Design", ip: "198.51.100.7", ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1" };
export const sam: Person = { name: "Sam Patel", email: "sam@patel.example.com", company: "", ip: "192.0.2.55", ua: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Mobile Safari/537.36" };
export const mia: Person = { name: "Mia Thompson", email: "mia@thompson.example.com", company: "" };

export const ago = (now: Date, hours: number) => new Date(now.getTime() - hours * 3_600_000);
const NEVER = new Date("2100-01-01T00:00:00Z");

export type Step = Readonly<{ at: Date; action: string; actor: string; ip?: string; ua?: string; detail?: string }>;

export const signedStep = (p: Person, at: Date): Step => ({ at, action: "signed", actor: p.email, ip: p.ip, ua: p.ua, detail: "Drawn signature · tapped Sign to sign electronically" });
export const viewedStep = (p: Person, at: Date): Step => ({ at, action: "viewed", actor: p.email, ip: p.ip, ua: p.ua });
export const emailedStep = (to: Person, at: Date): Step => ({ at, action: "emailed", actor: "system", detail: `Signing request to ${to.email}` });

export const trail = (contractId: string, genesisHash: string, steps: readonly Step[]) =>
  steps.reduce<readonly ReturnType<typeof chainedEvent>[]>((done, s) => {
    const facts = { contract_id: contractId, at: s.at, action: s.action, actor: s.actor, ip: s.ip ?? "", user_agent: s.ua ?? "", detail: s.detail ?? "" };
    return [...done, chainedEvent(facts, done.at(-1)?.hash ?? genesisHash)];
  }, []);

export type SignerSeed = Readonly<{ p: Person; status: string; sent?: Date; viewed?: Date; signed?: Date; values?: Readonly<Record<string, string>> }>;

export type Owner = Readonly<{ id: string; name: string; email: string }>;

export type ContractSeed = Readonly<{ templateId: string; title: string; template: string; values: Readonly<Record<string, string>>; status: string; inOrder?: boolean; message?: string; owner: Owner; created: Date; sent?: Date; signed?: Date; expires?: Date }>;

export const sampleOwner = (id: string): Owner => ({ id, name: sarah.name, email: id === "sample" ? "" : sarah.email });

const fills = (o: Readonly<Record<string, string>>): Record<string, Fill> => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { text: v }]));

export const contractRow = (id: string, o: ContractSeed) => {
  const draft = o.status === "draft";
  const markdown = draft ? o.template : fillPlaceholders(o.template, fills(o.values));
  return {
    id,
    template_id: o.templateId,
    title: o.title,
    markdown,
    content_sha256: draft ? "" : sha256(markdown),
    placeholders: fills(o.values),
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
  };
};

export const signerRows = (contractId: string, o: ContractSeed, people: readonly SignerSeed[]) =>
  people.map((x, i) => ({
    contract_id: contractId,
    position: i + 1,
    name: x.p.name,
    email: x.p.email,
    company_name: x.p.company,
    status: x.status,
    field_values: x.values ?? {},
    signature: x.signed ? signaturePng(x.p.name) : "",
    signature_kind: x.signed ? "drawn" : "",
    sent_at: x.sent ?? null,
    viewed_at: x.viewed ?? null,
    signed_at: x.signed ?? null,
    reminded_at: o.status === "draft" ? null : NEVER,
    ip: x.signed ? x.p.ip ?? "" : "",
    user_agent: x.signed ? x.p.ua ?? "" : "",
  }));
