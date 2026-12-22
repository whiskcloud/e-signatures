import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cropAround, padResize, shrunk } from "../src/client/ink.js";
import { authed } from "../src/flows/api.js";
import { ownerRefusal } from "../src/flows/contracts.js";
import { decline, opened, sign, type OpenIo, type Opened, type SignIo } from "../src/flows/sign.js";
import type { Identity } from "../src/identity.js";
import { tokenFor } from "../src/links.js";
import type { Contract, Signer } from "../src/model.js";

const now = new Date("2026-03-01T12:00:00Z");
const from = { actor: "", ip: "203.0.113.5", userAgent: "test" };
const contract = { id: "c1", title: "NDA", status: "sent", in_order: true, expires_at: null, closed_reason: "", markdown: "Terms", placeholders: {}, field_defaults: {}, owner_id: "u1" } as unknown as Contract;
const signer = (id: number, extra: Partial<Signer> = {}) => ({ id, contract_id: "c1", position: id, name: `Signer ${id}`, email: `s${id}@example.com`, status: "sent", field_values: {}, ...extra }) as unknown as Signer;
const all = [signer(1), signer(2)];
const open = (me: Signer, c: Contract = contract): Opened => ({ c, me, all, token: "t" });

const recording = () => {
  const calls: string[] = [];
  const io: SignIo = {
    viewed: async () => void calls.push("viewed"),
    sign: async (me, _values, _signature, kind, who) => (calls.push(`sign ${me.id} ${kind} ${who.actor}`), [{ ...me, status: "signed" }]),
    decline: async (me, reason, who) => (calls.push(`decline ${me.id} ${reason} ${who.actor}`), true),
    afterSigning: async () => void calls.push("after"),
    declined: async () => void calls.push("declined"),
  };
  return { calls, io };
};

const body = (calls: string[], sent: unknown) => async () => (calls.push("body"), sent);
const signature = { signature: "data:image/png;base64,AAAA", signature_kind: "typed" };

describe("who may sign or decline", () => {
  const closed: [string, Signer, Contract][] = [
    ["out of turn", all[1], contract],
    ["after signing", signer(1, { status: "signed" }), contract],
    ["once withdrawn", all[0], { ...contract, status: "withdrawn" }],
    ["once expired", all[0], { ...contract, expires_at: new Date("2026-02-01T00:00:00Z") }],
  ];
  closed.forEach(([name, me, c]) =>
    it(`refuses ${name}, recording nothing`, async () => {
      const { calls, io } = recording();
      const signed = await sign(io, open(me, c), { body: body(calls, signature), from, now });
      assert.equal(signed.json && signed.status, 409);
      assert.deepEqual(calls, []);
      const declined = await decline(io, open(me, c), { body: body(calls, { reason: "no" }), from, now: () => now });
      assert.equal(declined.json && declined.status, 409);
      assert.deepEqual(calls, ["body"]);
    }),
  );

  it("records the signer as the actor, then what follows", async () => {
    const { calls, io } = recording();
    await sign(io, open(all[0]), { body: body(calls, signature), from, now });
    await decline(io, open(all[0]), { body: body(calls, { reason: "Wrong date" }), from, now: () => now });
    assert.deepEqual(calls, ["body", "sign 1 typed s1@example.com", "after", "body", "decline 1 Wrong date s1@example.com", "declined"]);
  });

  it("asks for a signature before signing", async () => {
    const { calls, io } = recording();
    const answer = await sign(io, open(all[0]), { body: body(calls, {}), from, now });
    assert.equal(answer.json && answer.status, 400);
    assert.deepEqual(calls, ["body"]);
  });
});

describe("signing links", () => {
  const io = (c: Contract): OpenIo => ({
    settings: async () => ({ secret: "k" }) as never,
    signerById: async (id) => all.find((r) => r.id === id),
    contractById: async () => c,
    signers: async () => [...all],
  });
  it("opens a sent contract", async () => assert.equal((await opened(io(contract), tokenFor("k", 2)))?.me.id, 2));
  it("opens neither a draft nor a forged link", async () => {
    assert.equal(await opened(io({ ...contract, status: "draft" }), tokenFor("k", 2)), undefined);
    assert.equal(await opened(io(contract), tokenFor("other", 2)), undefined);
  });
});

describe("who may change a contract", () => {
  const who = (userId: string, roles: string[], audience = "team") => ({ audience, userId, roles, groups: [] }) as unknown as Identity;
  it("the sender or an admin", () => {
    assert.equal(ownerRefusal(who("u1", []), contract), undefined);
    assert.equal(ownerRefusal(who("u2", ["admin"]), contract), undefined);
    assert.ok(ownerRefusal(who("u2", []), contract));
    assert.ok(ownerRefusal(who("u1", [], "public"), contract));
  });
  it("looks up no key that isn't shaped like one", async () => {
    const asked: string[] = [];
    await authed({ keyFor: async (k) => void asked.push(k) as undefined }, "Bearer nonsense", undefined);
    assert.deepEqual(asked, []);
  });
});

describe("the signature pad", () => {
  it("resizes only when the size changes", () => {
    assert.equal(padResize({ width: 600, height: 200 }, { width: 300, height: 100 }, 2), undefined);
    assert.deepEqual(padResize({ width: 0, height: 0 }, { width: 300, height: 100 }, 5), { dpr: 3, width: 900, height: 300 });
  });
  it("crops with a margin and shrinks only wide ink", () => {
    assert.deepEqual(cropAround({ x0: 10, y0: 20, x1: 30, y1: 40 }), { x: 4, y: 14, width: 32, height: 32 });
    assert.equal(shrunk({ width: 600, height: 100 }), undefined);
    assert.deepEqual(shrunk({ width: 1200, height: 100 }), { width: 600, height: 50 });
  });
});
