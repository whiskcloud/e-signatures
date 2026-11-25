import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { belongsTo, checkAnswers, contractHtml, fieldPreview, fillPlaceholders, missingPlaceholders, parseContract, placeholderKeys, signersNeeded } from "../src/contract.js";
import { SAMPLES } from "../src/samples.js";

describe("parseContract", () => {
  it("splits text and fields, in order", () => {
    const p = parseContract('Intro\n\nStart date `{"line_type": "date", "input_type": "only_second_signer", "signer_field_id": "start"}`\n\nOutro');
    assert.deepEqual(p.parts.map((x) => x.kind), ["md", "field", "md"]);
    assert.equal(p.fields[0].id, "start");
    assert.equal(p.fields[0].label, "Start date");
    assert.equal(p.fields[0].who, "only_second_signer");
    assert.equal(p.fields[0].required, true);
    assert.deepEqual(p.errors, []);
  });
  it("makes an id from the label when none is given", () => assert.equal(parseContract('Job title `{"line_type":"text-input"}`').fields[0].id, "job-title"));
  it("checkboxes are optional unless required", () => {
    assert.equal(parseContract('Agree `{"line_type":"checkbox"}`').fields[0].required, false);
    assert.equal(parseContract('Agree `{"line_type":"checkbox","input_required":"yes"}`').fields[0].required, true);
  });
  it("keeps the text of a styling-only config", () => assert.equal(parseContract('Centered `{"text_align":"center"}`').parts[0].kind, "md"));
  const bad: [string, string, RegExp][] = [
    ["bad JSON", "X `{nope}`", /valid JSON/],
    ["an unknown line_type", 'X `{"line_type":"sig"}`', /line_type/],
    ["an unknown input_type", 'X `{"line_type":"date","input_type":"boss"}`', /input_type/],
    ["a select without options", 'X `{"line_type":"select-input"}`', /select_values/],
    ["duplicate ids", 'A `{"line_type":"date","signer_field_id":"d"}`\nB `{"line_type":"date","signer_field_id":"d"}`', /share the id/],
  ];
  bad.forEach(([name, md, re]) => it(`reports ${name}`, () => assert.match(parseContract(md).errors.join(" "), re)));
  it("every sample template parses cleanly", () => SAMPLES.forEach((s) => assert.deepEqual(parseContract(s.markdown).errors, [], s.key)));
});

describe("placeholders", () => {
  const md = "Between {{a}} and {{ b }}. Again {{a}}.";
  it("lists each key once", () => assert.deepEqual(placeholderKeys(md), ["a", "b"]));
  it("fills text, escaping Markdown", () => assert.equal(fillPlaceholders(md, { a: { text: "*X*" }, b: { markdown: "**Y**" } }), "Between \\*X\\* and **Y**. Again \\*X\\*."));
  it("leaves unfilled ones", () => assert.equal(fillPlaceholders(md, { a: { text: "X" } }), "Between X and {{ b }}. Again X."));
  it("names the missing ones", () => assert.deepEqual(missingPlaceholders(md, { a: { text: " " } }), ["a", "b"]));
});

describe("who fills in what", () => {
  const f = (who: string) => parseContract(`X \`{"line_type":"text-input","input_type":"${who}"}\``).fields[0];
  it("first, second, last and every", () => {
    assert.equal(belongsTo(f("only_first_signer"), 1, 3), true);
    assert.equal(belongsTo(f("only_first_signer"), 2, 3), false);
    assert.equal(belongsTo(f("only_second_signer"), 2, 3), true);
    assert.equal(belongsTo(f("only_last_signer"), 3, 3), true);
    assert.equal(belongsTo(f("only_last_signer"), 1, 1), true);
    assert.equal(belongsTo(f("every_signer"), 2, 3), true);
  });
  it("a second-signer field needs two signers", () => assert.equal(signersNeeded([f("only_second_signer")]), 2));
});

describe("checkAnswers", () => {
  const { fields } = parseContract(
    [
      'Name `{"line_type":"text-input","signer_field_id":"n"}`',
      'Notes `{"line_type":"text-area","signer_field_id":"notes","input_required":"no"}`',
      'Start `{"line_type":"date","signer_field_id":"d"}`',
      'Pay `{"line_type":"select-input","signer_field_id":"p","select_values":"Weekly\\nMonthly"}`',
      'Agree `{"line_type":"checkbox","signer_field_id":"ok","input_required":"yes"}`',
    ].join("\n"),
  );
  it("accepts complete answers", () => assert.deepEqual(checkAnswers(fields, { n: " Sarah ", d: "2026-11-01", p: "Weekly", ok: "yes" }), { ok: true, values: { n: "Sarah", notes: "", d: "2026-11-01", p: "Weekly", ok: "yes" } }));
  it("lists what is missing or wrong", () => {
    const r = checkAnswers(fields, { d: "2026-02-30", p: "Daily" });
    assert.equal(r.ok, false);
    assert.equal(!r.ok && r.errors.length, 4);
  });
});

describe("HTML", () => {
  it("escapes raw HTML and unsafe links", () => {
    const html = contractHtml(parseContract('<script>alert(1)</script>\n\n[x](javascript:alert(1))'), fieldPreview);
    assert.doesNotMatch(html, /<script>/);
    assert.doesNotMatch(html, /javascript:/);
  });
  it("highlights unfilled placeholders", () => assert.match(contractHtml(parseContract("Hi {{name}}"), fieldPreview), /<mark class="ph">name<\/mark>/));
  it("escapes field labels", () => assert.doesNotMatch(contractHtml(parseContract('<b>x</b> `{"line_type":"date"}`'), fieldPreview), /<b>x/));
});
