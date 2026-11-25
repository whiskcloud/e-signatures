import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { recipientFromToken, tokenFor } from "../src/links.js";

describe("signing links", () => {
  const secret = "test-secret";
  it("a genuine token names its recipient", () => assert.equal(recipientFromToken(secret, tokenFor(secret, 42)), 42));
  const forged: [string, string][] = [
    ["another recipient's mac", `43-${tokenFor(secret, 42).split("-")[1]}`],
    ["another secret", tokenFor("other", 42)],
    ["a shortened mac", tokenFor(secret, 42).slice(0, -1)],
    ["no mac", "42"],
    ["rubbish", "../../etc/passwd"],
  ];
  forged.forEach(([name, token]) => it(`refuses ${name}`, () => assert.equal(recipientFromToken(secret, token), 0)));
  it("refuses everything without a secret", () => assert.equal(recipientFromToken("", tokenFor("", 42)), 0));
});
