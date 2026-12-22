import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { contractFromPdfToken, pdfLink } from "../src/links.js";
import {
  contractProblems,
  eventHash,
  expiryFrom,
  genesis,
  isExpired,
  isSignatureImage,
  keyFrom,
  linkState,
  readContractInput,
  reminderDue,
  statusAfterSigning,
  verifyChain,
  webhookSignature,
  whoseTurn,
  type EventFacts,
  type Signer,
} from "../src/model.js";

const DAY = 86_400_000;
const now = new Date("2026-10-09T00:00:00Z");

const person = (position: number, status: Signer["status"], extra: Partial<Signer> = {}): Signer => ({
  id: position,
  contract_id: "cabc",
  position,
  name: `Signer ${position}`,
  email: `s${position}@example.com`,
  company_name: "",
  send_email: true,
  redirect_url: "",
  status,
  field_values: {},
  signature: "",
  signature_kind: "",
  sent_at: null,
  viewed_at: null,
  signed_at: null,
  reminded_at: null,
  decline_reason: "",
  ip: "",
  user_agent: "",
  ...extra,
});

describe("readContractInput", () => {
  it("reads the eSignatures shape", () => {
    const i = readContractInput(
      {
        title: "NDA",
        signers: [
          { name: "B", email: "B@Example.com", signing_order: "2" },
          { name: "A", email: "a@example.com", signing_order: "1", signature_request_delivery_methods: [] },
        ],
        placeholder_fields: [{ placeholder_key: "x", replace_with_text: "X" }, { placeholder_key: "y", replace_with_markdown: "**Y**" }],
        signer_fields: [{ signer_field_id: "f", default_value: "D" }],
        emails: { signature_request_subject: "Sign", signature_request_text: "Please" },
        expires_in_hours: "48",
        test: "yes",
        custom_webhook_url: "https://example.com/hook",
      },
      "Fallback",
    );
    assert.deepEqual(i.signers.map((s) => s.name), ["A", "B"]);
    assert.equal(i.in_order, true);
    assert.equal(i.signers[0].send_email, false);
    assert.equal(i.signers[1].email, "b@example.com");
    assert.deepEqual(i.placeholders, { x: { text: "X" }, y: { markdown: "**Y**" } });
    assert.deepEqual(i.field_defaults, { f: "D" });
    assert.equal(i.message, "Please");
    assert.equal(i.request_subject, "Sign");
    assert.equal(i.expires_in_hours, 48);
    assert.equal(i.test, true);
  });
  it("falls back to the template's title", () => assert.equal(readContractInput({}, "T").title, "T"));
});

describe("contractProblems", () => {
  const md = 'Between {{a}}.\n\nRole `{"line_type":"text-input","input_type":"only_second_signer"}`';
  const base = readContractInput({ title: "T", signers: [{ name: "A", email: "a@example.com" }, { name: "B", email: "b@example.com" }], placeholders: { a: "X" } }, "T");
  it("passes a complete contract", () => assert.deepEqual(contractProblems(md, base), []));
  const cases: [string, Record<string, unknown>, RegExp][] = [
    ["a missing blank", { placeholders: {} }, /Fill in a/],
    ["too few signers", { signers: [{ name: "A", email: "a@example.com" }] }, /at least 2/],
    ["a bad email", { signers: [{ name: "A", email: "nope" }, { name: "B", email: "b@example.com" }] }, /valid email/],
    ["a missing email when emailing", { signers: [{ name: "A" }, { name: "B", email: "b@example.com" }] }, /needs an email/],
    ["the same email twice", { signers: [{ name: "A", email: "a@example.com" }, { name: "B", email: "a@example.com" }] }, /listed twice/],
    ["an http webhook", { custom_webhook_url: "http://x.com" }, /https/],
  ];
  cases.forEach(([name, change, re]) =>
    it(`refuses ${name}`, () => assert.match(contractProblems(md, readContractInput({ title: "T", signers: base.signers, placeholders: { a: "X" }, ...change }, "T")).join(" "), re)),
  );
  it("allows no email when the link is shared by hand", () =>
    assert.deepEqual(contractProblems(md, readContractInput({ title: "T", signers: [{ name: "A", signature_request_delivery_methods: [] }, { name: "B", email: "b@example.com" }], placeholders: { a: "X" } }, "T")), []));
});

describe("whose turn", () => {
  it("in order: the first who hasn't signed", () => assert.deepEqual(whoseTurn(true, [person(1, "signed"), person(2, "sent"), person(3, "waiting")]).map((s) => s.position), [2]));
  it("together: everyone who hasn't signed", () => assert.deepEqual(whoseTurn(false, [person(1, "signed"), person(2, "sent"), person(3, "sent")]).map((s) => s.position), [2, 3]));
  it("nobody after a decline", () => assert.deepEqual(whoseTurn(false, [person(1, "declined"), person(2, "sent")]), []));
  it("signed when all have", () => {
    assert.equal(statusAfterSigning([person(1, "signed"), person(2, "signed")]), "signed");
    assert.equal(statusAfterSigning([person(1, "signed"), person(2, "sent")]), "sent");
  });
});

describe("links and expiry", () => {
  const c = { status: "sent" as const, in_order: true, closed_reason: "", expires_at: null };
  const all = [person(1, "signed"), person(2, "sent")];
  it("shows each signer the right thing", () => {
    assert.equal(linkState(c, all[0], all, now), "signed");
    assert.equal(linkState(c, all[1], all, now), "sign");
    assert.equal(linkState(c, person(3, "waiting"), [...all, person(3, "waiting")], now), "wait");
    assert.equal(linkState({ ...c, status: "signed" }, all[0], all, now), "done");
    assert.equal(linkState({ ...c, status: "withdrawn" }, all[1], all, now), "withdrawn");
    assert.equal(linkState({ ...c, status: "withdrawn", closed_reason: "declined" }, all[1], all, now), "declined");
    assert.equal(linkState({ ...c, status: "expired" }, all[1], all, now), "expired");
    assert.equal(linkState({ ...c, expires_at: now }, all[1], all, now), "expired");
    assert.equal(linkState({ ...c, expires_at: new Date(now.getTime() + 1) }, all[1], all, now), "sign");
  });
  it("expires by hours, then days, else never", () => {
    assert.equal(expiryFrom(now, 30, 2)?.getTime(), now.getTime() + 2 * 3_600_000);
    assert.equal(expiryFrom(now, 30, null)?.getTime(), now.getTime() + 30 * DAY);
    assert.equal(expiryFrom(now, 0, null), null);
  });
  it("is expired only when out and past its date", () => {
    assert.equal(isExpired({ status: "sent", expires_at: new Date(now.getTime() - 1) }, now), true);
    assert.equal(isExpired({ status: "signed", expires_at: new Date(now.getTime() - 1) }, now), false);
    assert.equal(isExpired({ status: "sent", expires_at: null }, now), false);
  });
});

describe("reminders", () => {
  const sent = new Date(now.getTime() - 3 * DAY);
  it("due after the interval", () => assert.equal(reminderDue({ status: "sent", sent_at: sent, reminded_at: null, send_email: true }, now, 3), true));
  it("not before", () => assert.equal(reminderDue({ status: "sent", sent_at: new Date(now.getTime() - DAY), reminded_at: null, send_email: true }, now, 3), false));
  it("not for link-only signers", () => assert.equal(reminderDue({ status: "sent", sent_at: sent, reminded_at: null, send_email: false }, now, 3), false));
  it("not when switched off", () => assert.equal(reminderDue({ status: "viewed", sent_at: sent, reminded_at: null, send_email: true }, now, 0), false));
});

describe("audit trail", () => {
  const e = (action: string, at: number): EventFacts => ({ contract_id: "cabc", at: new Date(at), action, actor: "a", ip: "", user_agent: "", detail: "" });
  const chain = [e("created", 1), e("sent", 2), e("signed", 3)].reduce<(EventFacts & { prev_hash: string; hash: string })[]>((acc, f) => {
    const prev = acc.at(-1)?.hash ?? genesis("cabc");
    return [...acc, { ...f, prev_hash: prev, hash: eventHash(prev, f) }];
  }, []);
  it("an untouched chain verifies", () => assert.equal(verifyChain("cabc", chain), -1));
  it("an edited event breaks it", () => assert.equal(verifyChain("cabc", chain.map((x, i) => (i === 1 ? { ...x, actor: "b" } : x))), 1));
  it("a removed event breaks it", () => assert.equal(verifyChain("cabc", [chain[0], chain[2]]), 1));
});

describe("signatures, webhooks, keys and PDF links", () => {
  it("accepts only PNG data URLs", () => {
    assert.equal(isSignatureImage("data:image/png;base64,iVBORw0KGgo="), true);
    assert.equal(isSignatureImage("data:image/svg+xml;base64,PHN2Zz4="), false);
  });
  it("signs webhook bodies with HMAC-SHA256", () => assert.equal(webhookSignature("key", "The quick brown fox jumps over the lazy dog"), "f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8"));
  it("reads the key from Basic, Bearer or the query", () => {
    assert.equal(keyFrom(`Basic ${Buffer.from("sk_abc:").toString("base64")}`, undefined), "sk_abc");
    assert.equal(keyFrom("Bearer sk_abc", undefined), "sk_abc");
    assert.equal(keyFrom(undefined, "sk_abc"), "sk_abc");
  });
  it("PDF links work until they expire", () => {
    const token = pdfLink("https://sign.example.com", "s", "cabcdefghjkmn", now).split("/pdf/")[1];
    assert.equal(contractFromPdfToken("s", token, now), "cabcdefghjkmn");
    assert.equal(contractFromPdfToken("other", token, now), "");
    assert.equal(contractFromPdfToken("s", token, new Date(now.getTime() + 4 * DAY)), "");
  });
});
