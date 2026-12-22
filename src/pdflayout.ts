import type { Token, Tokens } from "marked";
import { belongsTo, lexer, parseContract, shownValue, type FieldDef } from "./contract.js";
import { ACTION_LABEL, formatWhen, signerColor, type Contract, type Signer } from "./model.js";
import type { EventRow, Settings } from "./store.js";

export type Certificate = Readonly<{ contract: Contract; signers: readonly Signer[]; events: readonly EventRow[]; settings: Settings; verifyUrl: string }>;

export type Style = "regular" | "bold" | "italic";
export type Fonts = Readonly<Record<Style, Readonly<{ widthOfTextAtSize: (text: string, size: number) => number }>>>;
export type Rgb = readonly [number, number, number];
type Point = Readonly<{ x: number; y: number }>;

export type Op =
  | Readonly<{ kind: "page" }>
  | Readonly<{ kind: "text"; text: string; x: number; y: number; size: number; font: Style; color: Rgb; opacity?: number; rotate?: number }>
  | Readonly<{ kind: "box"; x: number; y: number; width: number; height: number; fill?: Rgb; border?: Rgb; borderWidth?: number }>
  | Readonly<{ kind: "circle"; x: number; y: number; size: number; color: Rgb }>
  | Readonly<{ kind: "line"; start: Point; end: Point; thickness: number; color: Rgb }>
  | Readonly<{ kind: "image"; png: Uint8Array; x: number; y: number; width: number; height: number }>;

export const W = 595.28;
export const H = 841.89;

export const deviceName = (ua: string) => {
  const os = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android" : /Mac OS X|Macintosh/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "";
  const browser = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "";
  return [browser, os].filter(Boolean).join(" on ") || (ua ? ua.slice(0, 60) : "Unknown device");
};

const dataUrlBytes = (v: string) => Uint8Array.from(Buffer.from(v.slice(v.indexOf(",") + 1), "base64"));
const pngSize = (png: Uint8Array) => {
  const header = new DataView(png.buffer, png.byteOffset, png.byteLength);
  return { width: header.getUint32(16), height: header.getUint32(20) };
};
const hexRgb = (hex: string): Rgb => [parseInt(hex.slice(1, 3), 16) / 255, parseInt(hex.slice(3, 5), 16) / 255, parseInt(hex.slice(5, 7), 16) / 255];

type Flow = Readonly<{ y: number; ops: readonly Op[] }>;
type Step = (y: number) => Flow;

const sequence =
  (steps: readonly Step[]): Step =>
  (start) => {
    const flows = steps.reduce<readonly Flow[]>((done, step) => [...done, step(done.at(-1)?.y ?? start)], []);
    return { y: flows.at(-1)?.y ?? start, ops: flows.flatMap((f) => f.ops) };
  };
const down =
  (by: number): Step =>
  (y) => ({ y: y - by, ops: [] });
const draw =
  (ops: (y: number) => readonly Op[]): Step =>
  (y) => ({ y, ops: ops(y) });

const text = (t: string, x: number, y: number, size: number, font: Style, color: Rgb): Op => ({ kind: "text", text: t, x, y, size, font, color });
const rule = (from: number, to: number, y: number, thickness: number, color: Rgb): Op => ({ kind: "line", start: { x: from, y }, end: { x: to, y }, thickness, color });
const stroke = (x1: number, y1: number, x2: number, y2: number, thickness: number, color: Rgb): Op => ({ kind: "line", start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, thickness, color });
const image = (png: Uint8Array, x: number, y: number, width: number, height: number): Op => ({ kind: "image", png, x, y, width, height });

type Run = Readonly<{ text: string; style: Style }>;

const runsOf = (tokens: readonly Token[] | undefined, style: Style = "regular"): readonly Run[] =>
  (tokens ?? []).flatMap((t): readonly Run[] => {
    const tk = t as Tokens.Generic;
    if (t.type === "strong") return runsOf(tk.tokens, "bold");
    if (t.type === "em") return runsOf(tk.tokens, style === "bold" ? "bold" : "italic");
    if (t.type === "br") return [{ text: "\n", style }];
    if (tk.tokens?.length) return runsOf(tk.tokens, style);
    return [{ text: String(tk.text ?? tk.raw ?? "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'"), style }];
  });

type Word = Readonly<{ text: string; style: Style; br?: boolean }>;
const wordsOf = (runs: readonly Run[]): readonly Word[] =>
  runs.flatMap((r) => r.text.split(/(\n)|\s+/).flatMap((w): Word[] => (w === "\n" ? [{ text: "", style: r.style, br: true }] : w ? [{ text: w, style: r.style }] : [])));

const lines = (words: readonly Word[], fonts: Fonts, size: number, width: number): readonly (readonly Word[])[] =>
  words.reduce<Word[][]>(
    (acc, w) => {
      const line = acc[acc.length - 1];
      if (w.br) return [...acc, []];
      const wide = [...line, w].reduce((x, o, i) => x + fonts[o.style].widthOfTextAtSize(o.text, size) + (i ? fonts.regular.widthOfTextAtSize(" ", size) : 0), 0);
      return wide <= width || line.length === 0 ? [...acc.slice(0, -1), [...line, w]] : [...acc, [w]];
    },
    [[]],
  );

const wordOps = (line: readonly Word[], fonts: Fonts, x: number, y: number, size: number, color: Rgb): readonly Op[] =>
  line.reduce<Readonly<{ end: number; ops: readonly Op[] }>>(
    (acc, w, n) => {
      const at = n ? acc.end + fonts.regular.widthOfTextAtSize(" ", size) : acc.end;
      return { end: at + fonts[w.style].widthOfTextAtSize(w.text, size), ops: [...acc.ops, text(w.text, at, y, size, w.style, color)] };
    },
    { end: x, ops: [] },
  ).ops;

export const agreementOps = (c: Certificate, fonts: Fonts): readonly Op[] => {
  const M = 64;
  const ink: Rgb = [0.1, 0.1, 0.09];
  const muted: Rgb = [0.45, 0.43, 0.39];
  const grey: Rgb = [0.82, 0.8, 0.76];
  const answer: Rgb = [0.07, 0.09, 0.2];
  const tz = c.settings.time_zone;
  const newPage: readonly Op[] = [
    { kind: "page" },
    ...(c.contract.test ? [{ kind: "text" as const, text: "TEST", x: W / 2 - 110, y: H / 2 - 40, size: 120, font: "bold" as const, color: [0.85, 0.2, 0.2] as const, opacity: 0.08, rotate: 35 }] : []),
  ];
  const need =
    (h: number): Step =>
    (y) =>
      y - h < M + 20 ? { y: H - M, ops: newPage } : { y, ops: [] };

  const paragraph = (runs: readonly Run[], x: number, size: number, lead: number, color: Rgb = ink): Step =>
    sequence(lines(wordsOf(runs), fonts, size, W - M - x).map((line) => sequence([need(lead), draw((y) => wordOps(line, fonts, x, y - size, size, color)), down(lead)])));

  const BODY = 10.5;
  const LEAD = 15.5;

  const tableRow = (cells: readonly Tokens.TableCell[], x: number, cw: number, header: boolean): Step => {
    const wrapped = cells.map((cell) => lines(wordsOf(runsOf(cell.tokens, header ? "bold" : "regular")), fonts, 9.5, cw - 10));
    const h = Math.max(...wrapped.map((l) => l.length)) * 13 + 8;
    return sequence([
      need(h),
      draw((y) => wrapped.flatMap((ls, ci) => ls.flatMap((line, li) => wordOps(line, fonts, x + ci * cw + 5, y - 13 - li * 13, 9.5, ink)))),
      down(h),
      draw((y) => [rule(x, W - M, y, header ? 0.8 : 0.4, grey)]),
    ]);
  };

  const list = (tk: Tokens.Generic, x: number): Step =>
    sequence([
      ...((tk.items ?? []) as Tokens.ListItem[]).map((item, n) => {
        const mark = tk.ordered ? `${(Number(tk.start) || 1) + n}.` : "•";
        const inner = item.tokens.flatMap((it) => (it.type === "text" ? [{ ...it, type: "paragraph" } as Token] : [it]));
        return sequence([
          need(LEAD),
          draw((y) => [text(mark, x + 2, y - BODY, BODY, "regular", muted)]),
          ...inner.map((it, k) =>
            it.type === "paragraph" ? sequence([paragraph(runsOf((it as Tokens.Paragraph).tokens), x + 18, BODY, LEAD), down(k < inner.length - 1 ? 3 : 0)]) : block(it, x + 18),
          ),
          down(3),
        ]);
      }),
      down(6),
    ]);

  const blockquote =
    (tk: Tokens.Generic, x: number): Step =>
    (top) => {
      const body = sequence((tk.tokens ?? []).map((it: Token) => block(it, x + 14)))(top);
      const brokePage = body.ops.some((op) => op.kind === "page");
      return brokePage ? body : { y: body.y, ops: [...body.ops, { kind: "box", x, y: body.y + 6, width: 2, height: top - body.y - 6, fill: grey }] };
    };

  const block = (t: Token, x: number): Step => {
    const tk = t as Tokens.Generic;
    switch (t.type) {
      case "heading": {
        const size = tk.depth === 1 ? 17 : tk.depth === 2 ? 13.5 : 11.5;
        return sequence([down(tk.depth <= 2 ? 10 : 6), need(size * 2 + LEAD * 2), paragraph(runsOf(tk.tokens, "bold"), x, size, size * 1.35), down(4)]);
      }
      case "paragraph":
        return sequence([paragraph(runsOf(tk.tokens), x, BODY, LEAD), down(7)]);
      case "list":
        return list(tk, x);
      case "blockquote":
        return blockquote(tk, x);
      case "hr":
        return sequence([need(20), down(8), draw((y) => [rule(x, W - M, y, 0.6, grey)]), down(14)]);
      case "table": {
        const table = t as Tokens.Table;
        const cw = (W - M - x) / table.header.length;
        return sequence([tableRow(table.header, x, cw, true), ...table.rows.map((cells) => tableRow(cells, x, cw, false)), down(10)]);
      }
      case "code":
        return sequence([paragraph([{ text: String(tk.text ?? ""), style: "regular" }], x + 8, 9.5, 13.5, muted), down(6)]);
      case "space":
        return sequence([]);
      default:
        return tk.text ? paragraph([{ text: String(tk.text), style: "regular" }], x, BODY, LEAD) : sequence([]);
    }
  };

  const tickBox = (on: boolean, y: number): readonly Op[] => [
    { kind: "box", x: M, y: y - 11, width: 10, height: 10, border: answer, borderWidth: 0.9 },
    ...(on ? [stroke(M + 2, y - 6, M + 4.3, y - 8.6, 1.4, answer), stroke(M + 4.3, y - 8.6, M + 8.4, y - 3, 1.4, answer)] : []),
  ];

  const field = (f: FieldDef): Step => {
    const count = c.signers.length;
    const owners = c.signers.filter((s) => belongsTo(f, s.position, count));
    if (f.type === "checkbox")
      return sequence([
        need(LEAD * 2 + 8),
        ...owners.map((s) =>
          sequence([need(LEAD + 4), draw((y) => tickBox(s.field_values[f.id] === "yes", y)), paragraph([{ text: owners.length > 1 ? `${f.label} (${s.name})` : f.label, style: "regular" }], M + 18, BODY, LEAD)]),
        ),
        down(6),
      ]);
    return sequence([
      need(LEAD * 2 + 8),
      draw((y) => [text(f.label, M, y - 9, 8.5, "bold", muted)]),
      down(14),
      ...owners.map((s) => {
        const v = s.field_values[f.id] ?? "";
        const shown = v ? shownValue(f, v) : "—";
        return paragraph([{ text: owners.length > 1 ? `${s.name}: ${shown}` : shown, style: "regular" }], M, 11, 16, answer);
      }),
      draw((y) => [rule(M, W - M, y + 2, 0.5, grey)]),
      down(12),
    ]);
  };

  const colW = (W - 2 * M - 28) / 2;
  const signatureImage = (signature: string, x: number, top: number): Op => {
    const png = dataUrlBytes(signature);
    const size = pngSize(png);
    const scale = Math.min(colW / size.width, 54 / size.height);
    return image(png, x, top - 58 + (54 - size.height * scale) / 2, size.width * scale, size.height * scale);
  };
  const signatureColumn = (s: Signer, x: number, top: number): readonly Op[] => [
    ...(s.signature ? [signatureImage(s.signature, x, top)] : []),
    rule(x, x + colW, top - 62, 0.7, grey),
    text(s.name, x, top - 78, 10.5, "bold", ink),
    ...(s.company_name ? [text(s.company_name, x, top - 92, 9, "regular", muted)] : []),
    text(s.signed_at ? `Signed ${formatWhen(s.signed_at, tz)}` : "Not signed", x, top - (s.company_name ? 105 : 92), 8.5, "regular", muted),
  ];
  const signatureRow = (pair: readonly Signer[]): Step =>
    sequence([need(118), (top) => ({ y: top - 120, ops: pair.flatMap((s, k) => signatureColumn(s, M + k * (colW + 28), top)) })]);
  const pairs = Array.from({ length: Math.ceil(c.signers.length / 2) }, (_, n) => c.signers.slice(n * 2, n * 2 + 2));

  const body = sequence([
    paragraph([{ text: c.contract.title, style: "bold" }], M, 22, 28),
    down(12),
    ...parseContract(c.contract.markdown).parts.map((p) => (p.kind === "md" ? sequence(lexer(p.text).map((t) => block(t, M))) : field(p.field))),
    down(10),
    need(150),
    paragraph([{ text: "Signatures", style: "bold" }], M, 13.5, 18),
    down(8),
    ...pairs.map(signatureRow),
  ]);
  return [...newPage, ...body(H - M).ops];
};

export const certificateOps = (c: Certificate, fonts: Fonts): readonly Op[] => {
  const M = 48;
  const ink: Rgb = [0.12, 0.11, 0.1];
  const muted: Rgb = [0.42, 0.4, 0.36];
  const grey: Rgb = [0.89, 0.87, 0.84];
  const accent = hexRgb(/^#[0-9a-f]{6}$/i.test(c.settings.accent) ? c.settings.accent : "#e85d2a");
  const tz = c.settings.time_zone;
  const when = (d: Date | null) => (d ? formatWhen(d, tz) : "");
  const k = c.contract;

  const newPage: Step = () => ({ y: H - M - 28, ops: [{ kind: "page" }, text(`${k.title} · certificate, continued`, M, H - M, 9, "regular", muted)] });
  const need =
    (h: number): Step =>
    (y) =>
      y - h < M + 24 ? newPage(y) : { y, ops: [] };
  const fit = (s: string, size: number, font: Style, width: number): string =>
    s.length > 1 && fonts[font].widthOfTextAtSize(s, size) > width ? fit(s.slice(0, -2) + "…", size, font, width) : s;
  const say = (s: string, x: number, y: number, size: number, font: Style, color = ink, width = W - M - x) => text(fit(s, size, font, width), x, y, size, font, color);
  const line = (s: string, x: number, size: number, font: Style, color = ink, width = W - M - x): Step => draw((y) => [say(s, x, y, size, font, color, width)]);

  const rows: readonly (readonly [string, string])[] = [
    ["Contract ID", k.id],
    ["Sent by", k.owner_email ? `${k.owner_name || k.owner_email} <${k.owner_email}>` : k.owner_name || c.settings.business_name],
    ["Sent", when(k.sent_at)],
    ["Signed by everyone", when(k.signed_at)],
    ["Agreement SHA-256", k.content_sha256],
    ...(k.test ? [["Test", "Yes: a test contract, not for real use"] as const] : []),
    ["Check this file", c.verifyUrl],
  ];

  const signatureImage = (signature: string, top: number): readonly Op[] => {
    const png = dataUrlBytes(signature);
    const size = pngSize(png);
    const scale = Math.min(190 / size.width, 56 / size.height);
    return [
      image(png, W - M - 20 - size.width * scale, top - 18 - 56 + (56 - size.height * scale) / 2, size.width * scale, size.height * scale),
      rule(W - M - 214, W - M - 20, top - 78, 0.6, grey),
    ];
  };

  const signerCard = (r: Signer, top: number): readonly Op[] => {
    const nameY = top - 20;
    const emailY = nameY - 15;
    const signedY = emailY - 18;
    const howY = signedY - 13;
    const deviceY = howY - 12;
    return [
      { kind: "box", x: M, y: top - 92, width: W - 2 * M, height: 92, border: grey, borderWidth: 0.6, fill: [1, 1, 1] },
      { kind: "box", x: M, y: top - 92, width: 3, height: 92, fill: hexRgb(signerColor(r.position)) },
      say(r.name, M + 16, nameY, 11.5, "bold", ink, 250),
      say([r.email, r.company_name].filter(Boolean).join(" · ") || "No email", M + 16, emailY, 9.5, "regular", muted, 250),
      say(`Signed ${when(r.signed_at)}`, M + 16, signedY, 9, "regular", ink, 250),
      say(`${r.signature_kind === "typed" ? "Typed" : "Drawn"} signature · ${r.send_email ? "from an emailed link" : "from a shared link"} · IP ${r.ip || "unknown"}`, M + 16, howY, 8.5, "regular", muted, 250),
      say(deviceName(r.user_agent), M + 16, deviceY, 8.5, "regular", muted, 250),
      ...(r.signature ? signatureImage(r.signature, top) : []),
    ];
  };

  const col = { when: M, what: M + 150, who: M + 270, ip: W - M - 80 };
  const head = sequence([
    draw((y) => [say("When", col.when, y, 8, "bold", muted), say("What", col.what, y, 8, "bold", muted), say("Who", col.who, y, 8, "bold", muted), say("IP address", col.ip, y, 8, "bold", muted)]),
    down(6),
    draw((y) => [rule(M, W - M, y, 0.6, grey)]),
    down(14),
  ]);
  const eventRow = (e: EventRow): Step =>
    sequence([
      (y) => (y < M + 40 ? sequence([newPage, head])(y) : { y, ops: [] }),
      draw((y) => [
        say(formatWhen(e.at, tz), col.when, y, 8.5, "regular", ink, 145),
        say(ACTION_LABEL[e.action] ?? e.action, col.what, y, 8.5, "bold", ink, 115),
        say(e.actor, col.who, y, 8.5, "regular", ink, col.ip - col.who - 8),
        say(e.ip, col.ip, y, 8.5, "regular", muted, 80),
      ]),
      ...(e.detail ? [down(11), line(e.detail, col.what, 7.5, "regular", muted, W - M - col.what)] : []),
      down(16),
    ]);

  const body = sequence([
    draw((y) => [{ kind: "circle", x: M + 6, y: y + 4, size: 6, color: accent }]),
    line(c.settings.business_name, M + 20, 11, "bold"),
    line("Certificate of completion", W - M - fonts.bold.widthOfTextAtSize("Certificate of completion", 11), 11, "bold", muted),
    down(46),
    line(k.title, M, 24, "bold"),
    down(22),
    line(`Signed by ${c.signers.map((r) => r.name).join(", ")}`, M, 11, "regular", muted),
    down(26),
    draw((y) => [{ kind: "box", x: M, y: y - rows.length * 18 - 14, width: W - 2 * M, height: rows.length * 18 + 22, fill: [0.97, 0.96, 0.94], border: grey, borderWidth: 0.6 }]),
    down(10),
    ...rows.map(([key, v]) => sequence([line(key, M + 14, 9, "bold", muted), line(v, M + 130, key.includes("SHA") ? 8 : 9.5, "regular", ink, W - 2 * M - 140), down(18)])),
    down(28),
    line("Signers", M, 13, "bold"),
    down(14),
    ...c.signers.map((r) => sequence([need(104), (top) => ({ y: top - 104, ops: signerCard(r, top) })])),
    down(14),
    need(60),
    line("Timeline", M, 13, "bold"),
    down(20),
    head,
    ...c.events.map(eventRow),
    down(10),
    need(50),
    draw((y) => [rule(M, W - M, y, 0.6, grey)]),
    down(16),
    line(`Audit trail hash ${c.events.at(-1)?.hash ?? ""}`, M, 7.5, "regular", muted),
    down(12),
    line("Each event's hash covers the one before it, so a changed or missing event shows. Times are in " + tz + ".", M, 7.5, "regular", muted),
  ]);
  return [{ kind: "page" }, ...body(H - M).ops];
};

export const footerOps = (n: number, agreementPages: number, pageCount: number, contractId: string, fonts: Fonts): readonly Op[] => {
  const muted: Rgb = [0.45, 0.43, 0.39];
  const label = n < agreementPages ? `Page ${n + 1} of ${agreementPages}` : `Certificate page ${n - agreementPages + 1} of ${pageCount - agreementPages}`;
  return [text(label, W - 64 - fonts.regular.widthOfTextAtSize(label, 8), 30, 8, "regular", muted), text(contractId, 64, 30, 8, "regular", muted)];
};
