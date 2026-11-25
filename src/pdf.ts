// The signed PDF, made with pdf-lib once everyone has signed: the agreement typeset from its
// Markdown with every answer filled in, each signer's signature, and certificate pages that
// record who signed, how, from where and when. pdf-lib is loaded only when a PDF is made.
import { readFile } from "node:fs/promises";
import type { Token, Tokens } from "marked";
import { belongsTo, lexer, parseContract, shownValue, type FieldDef } from "./contract.js";
import { ACTION_LABEL, formatWhen, signerColor, type Contract, type Signer } from "./model.js";
import { fontkit, pdfLib } from "./pdflib.js";
import type { EventRow, Settings } from "./store.js";

type PdfLib = typeof import("pdf-lib");
type PDFPage = import("pdf-lib").PDFPage;
type PDFFont = import("pdf-lib").PDFFont;
type PDFDocument = import("pdf-lib").PDFDocument;
type RGB = ReturnType<PdfLib["rgb"]>;

// The fonts ship with the app (OFL). The build copies them next to the bundle; tests read them
// from node_modules.
const fontFile = async (file: string) =>
  readFile(new URL(`./fonts/${file}`, import.meta.url)).catch(() =>
    readFile(new URL(`../node_modules/@expo-google-fonts/figtree/${file.replace(/^Figtree_|\.ttf$/g, "")}/${file}`, import.meta.url)),
  );

// deviceName turns a user agent into a few words: "Safari on iPhone".
export const deviceName = (ua: string) => {
  const os = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android" : /Mac OS X|Macintosh/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "";
  const browser = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "";
  return [browser, os].filter(Boolean).join(" on ") || (ua ? ua.slice(0, 60) : "Unknown device");
};

const dataUrlBytes = (v: string) => Uint8Array.from(Buffer.from(v.slice(v.indexOf(",") + 1), "base64"));
const hexRgb = (L: PdfLib, hex: string) => L.rgb(parseInt(hex.slice(1, 3), 16) / 255, parseInt(hex.slice(3, 5), 16) / 255, parseInt(hex.slice(5, 7), 16) / 255);

// ----- Inline text: runs of one style, broken into lines -----

type Style = "regular" | "bold" | "italic";
type Run = Readonly<{ text: string; style: Style }>;

// runsOf flattens Markdown's inline tokens into styled runs of text.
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

type Fonts = Readonly<Record<Style, PDFFont>>;

// lines greedily fills lines up to `width`.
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

// ----- The page cursor -----

const W = 595.28;
const H = 841.89;

type Cursor = {
  page: PDFPage;
  y: number;
};

export type Certificate = Readonly<{ contract: Contract; signers: readonly Signer[]; events: readonly EventRow[]; settings: Settings; verifyUrl: string }>;

// contractPdf typesets the agreement, the signatures and the certificate.
export const contractPdf = async (c: Certificate): Promise<Uint8Array> => {
  const L = await pdfLib();
  const pdf = await L.PDFDocument.create();
  pdf.registerFontkit(await fontkit());
  const [r, b, i] = await Promise.all([fontFile("Figtree_400Regular.ttf"), fontFile("Figtree_600SemiBold.ttf"), fontFile("Figtree_400Regular_Italic.ttf")]);
  const fonts: Fonts = { regular: await pdf.embedFont(r, { subset: true }), bold: await pdf.embedFont(b, { subset: true }), italic: await pdf.embedFont(i, { subset: true }) };
  await drawAgreement(L, pdf, c, fonts);
  const agreementPages = pdf.getPageCount();
  await drawCertificate(L, pdf, c, fonts);
  const muted = L.rgb(0.45, 0.43, 0.39);
  pdf.getPages().forEach((p, n) => {
    const label = n < agreementPages ? `Page ${n + 1} of ${agreementPages}` : `Certificate page ${n - agreementPages + 1} of ${pdf.getPageCount() - agreementPages}`;
    p.drawText(label, { x: W - 64 - fonts.regular.widthOfTextAtSize(label, 8), y: 30, size: 8, font: fonts.regular, color: muted });
    p.drawText(c.contract.id, { x: 64, y: 30, size: 8, font: fonts.regular, color: muted });
  });
  pdf.setTitle(c.contract.title);
  pdf.setProducer(`${c.settings.business_name} (runs on Whisk)`);
  pdf.setModificationDate(c.contract.signed_at ?? new Date());
  return pdf.save();
};

const drawAgreement = async (L: PdfLib, pdf: PDFDocument, c: Certificate, fonts: Fonts) => {
  const M = 64;
  const ink = L.rgb(0.1, 0.1, 0.09);
  const muted = L.rgb(0.45, 0.43, 0.39);
  const rule = L.rgb(0.82, 0.8, 0.76);
  const answer = L.rgb(0.07, 0.09, 0.2);
  const tz = c.settings.time_zone;
  const cur: Cursor = { page: pdf.addPage([W, H]), y: H - M };
  const stamp = () => {
    if (c.contract.test) cur.page.drawText("TEST", { x: W / 2 - 110, y: H / 2 - 40, size: 120, font: fonts.bold, color: L.rgb(0.85, 0.2, 0.2), opacity: 0.08, rotate: L.degrees(35) });
  };
  stamp();
  const newPage = () => {
    cur.page = pdf.addPage([W, H]);
    cur.y = H - M;
    stamp();
  };
  const need = (h: number) => {
    if (cur.y - h < M + 20) newPage();
  };

  // paragraph draws styled words, wrapped, starting at x.
  const paragraph = (runs: readonly Run[], x: number, size: number, lead: number, color: RGB = ink, f: Fonts = fonts) => {
    const width = W - M - x;
    lines(wordsOf(runs), f, size, width).forEach((line) => {
      need(lead);
      let at = x;
      line.forEach((w, n) => {
        if (n) at += f.regular.widthOfTextAtSize(" ", size);
        cur.page.drawText(w.text, { x: at, y: cur.y - size, size, font: f[w.style], color });
        at += f[w.style].widthOfTextAtSize(w.text, size);
      });
      cur.y -= lead;
    });
  };

  const BODY = 10.5;
  const LEAD = 15.5;

  const block = (t: Token, x: number) => {
    const tk = t as Tokens.Generic;
    switch (t.type) {
      case "heading": {
        const size = tk.depth === 1 ? 17 : tk.depth === 2 ? 13.5 : 11.5;
        cur.y -= tk.depth <= 2 ? 10 : 6;
        need(size * 2 + LEAD * 2);
        paragraph(runsOf(tk.tokens, "bold"), x, size, size * 1.35);
        cur.y -= 4;
        return;
      }
      case "paragraph":
        paragraph(runsOf(tk.tokens), x, BODY, LEAD);
        cur.y -= 7;
        return;
      case "list": {
        const items = (tk.items ?? []) as Tokens.ListItem[];
        items.forEach((item, n) => {
          need(LEAD);
          const mark = tk.ordered ? `${(Number(tk.start) || 1) + n}.` : "•";
          cur.page.drawText(mark, { x: x + 2, y: cur.y - BODY, size: BODY, font: fonts.regular, color: muted });
          const inner = item.tokens.flatMap((it) => (it.type === "text" ? [{ ...it, type: "paragraph" } as Token] : [it]));
          inner.forEach((it, k) => (it.type === "paragraph" ? (paragraph(runsOf((it as Tokens.Paragraph).tokens), x + 18, BODY, LEAD), k < inner.length - 1 && (cur.y -= 3)) : block(it, x + 18)));
          cur.y -= 3;
        });
        cur.y -= 6;
        return;
      }
      case "blockquote": {
        const top = cur.y;
        const page = cur.page;
        (tk.tokens ?? []).forEach((it: Token) => block(it, x + 14));
        if (page === cur.page) page.drawRectangle({ x, y: cur.y + 6, width: 2, height: top - cur.y - 6, color: rule });
        return;
      }
      case "hr":
        need(20);
        cur.y -= 8;
        cur.page.drawLine({ start: { x, y: cur.y }, end: { x: W - M, y: cur.y }, thickness: 0.6, color: rule });
        cur.y -= 14;
        return;
      case "table": {
        const table = t as Tokens.Table;
        const cols = table.header.length;
        const cw = (W - M - x) / cols;
        const row = (cells: readonly Tokens.TableCell[], header: boolean) => {
          const wrapped = cells.map((cell) => lines(wordsOf(runsOf(cell.tokens, header ? "bold" : "regular")), fonts, 9.5, cw - 10));
          const h = Math.max(...wrapped.map((l) => l.length)) * 13 + 8;
          need(h);
          wrapped.forEach((ls, ci) =>
            ls.forEach((line, li) => {
              let at = x + ci * cw + 5;
              line.forEach((w, n) => {
                if (n) at += fonts.regular.widthOfTextAtSize(" ", 9.5);
                cur.page.drawText(w.text, { x: at, y: cur.y - 13 - li * 13, size: 9.5, font: fonts[w.style], color: ink });
                at += fonts[w.style].widthOfTextAtSize(w.text, 9.5);
              });
            }),
          );
          cur.y -= h;
          cur.page.drawLine({ start: { x, y: cur.y }, end: { x: W - M, y: cur.y }, thickness: header ? 0.8 : 0.4, color: rule });
        };
        row(table.header, true);
        table.rows.forEach((cells) => row(cells, false));
        cur.y -= 10;
        return;
      }
      case "code":
        paragraph([{ text: String(tk.text ?? ""), style: "regular" }], x + 8, 9.5, 13.5, muted);
        cur.y -= 6;
        return;
      case "space":
        return;
      default:
        if (tk.text) paragraph([{ text: String(tk.text), style: "regular" }], x, BODY, LEAD);
    }
  };

  // A field shows its label, then each answer that belongs to it.
  const field = (f: FieldDef) => {
    const count = c.signers.length;
    const owners = c.signers.filter((s) => belongsTo(f, s.position, count));
    need(LEAD * 2 + 8);
    if (f.type === "checkbox") {
      owners.forEach((s) => {
        need(LEAD + 4);
        const on = s.field_values[f.id] === "yes";
        cur.page.drawRectangle({ x: M, y: cur.y - 11, width: 10, height: 10, borderColor: answer, borderWidth: 0.9 });
        if (on) {
          const top = cur.y;
          cur.page.drawLine({ start: { x: M + 2, y: top - 6 }, end: { x: M + 4.3, y: top - 8.6 }, thickness: 1.4, color: answer });
          cur.page.drawLine({ start: { x: M + 4.3, y: top - 8.6 }, end: { x: M + 8.4, y: top - 3 }, thickness: 1.4, color: answer });
        }
        paragraph([{ text: owners.length > 1 ? `${f.label} (${s.name})` : f.label, style: "regular" }], M + 18, BODY, LEAD);
      });
      cur.y -= 6;
      return;
    }
    cur.page.drawText(f.label, { x: M, y: cur.y - 9, size: 8.5, font: fonts.bold, color: muted });
    cur.y -= 14;
    owners.forEach((s) => {
      const v = s.field_values[f.id] ?? "";
      const shown = v ? shownValue(f, v) : "—";
      paragraph([{ text: owners.length > 1 ? `${s.name}: ${shown}` : shown, style: "regular" }], M, 11, 16, answer);
    });
    cur.page.drawLine({ start: { x: M, y: cur.y + 2 }, end: { x: W - M, y: cur.y + 2 }, thickness: 0.5, color: rule });
    cur.y -= 12;
  };

  // The title, then the agreement.
  paragraph([{ text: c.contract.title, style: "bold" }], M, 22, 28);
  cur.y -= 12;
  parseContract(c.contract.markdown).parts.forEach((p) => (p.kind === "md" ? lexer(p.text).forEach((t) => block(t, M)) : field(p.field)));

  // The signatures, two to a row.
  cur.y -= 10;
  need(150);
  paragraph([{ text: "Signatures", style: "bold" }], M, 13.5, 18);
  cur.y -= 8;
  const colW = (W - 2 * M - 28) / 2;
  for (let n = 0; n < c.signers.length; n += 2) {
    need(118);
    const top = cur.y;
    for (const [k, s] of c.signers.slice(n, n + 2).entries()) {
      const x = M + k * (colW + 28);
      if (s.signature) {
        const img = await pdf.embedPng(dataUrlBytes(s.signature));
        const scale = Math.min(colW / img.width, 54 / img.height);
        cur.page.drawImage(img, { x, y: top - 58 + (54 - img.height * scale) / 2, width: img.width * scale, height: img.height * scale });
      }
      cur.page.drawLine({ start: { x, y: top - 62 }, end: { x: x + colW, y: top - 62 }, thickness: 0.7, color: rule });
      cur.page.drawText(s.name, { x, y: top - 78, size: 10.5, font: fonts.bold, color: ink });
      if (s.company_name) cur.page.drawText(s.company_name, { x, y: top - 92, size: 9, font: fonts.regular, color: muted });
      cur.page.drawText(s.signed_at ? `Signed ${formatWhen(s.signed_at, tz)}` : "Not signed", { x, y: top - (s.company_name ? 105 : 92), size: 8.5, font: fonts.regular, color: muted });
    }
    cur.y = top - 120;
  }
};

// The certificate pages, A4, drawn top to bottom with a cursor that starts a new page when full.
const drawCertificate = async (L: PdfLib, pdf: PDFDocument, c: Certificate, fonts: Fonts) => {
  const { regular, bold } = fonts;
  const M = 48;
  const ink = L.rgb(0.12, 0.11, 0.1);
  const muted = L.rgb(0.42, 0.4, 0.36);
  const line = L.rgb(0.89, 0.87, 0.84);
  const accent = hexRgb(L, /^#[0-9a-f]{6}$/i.test(c.settings.accent) ? c.settings.accent : "#e85d2a");
  const tz = c.settings.time_zone;
  const when = (d: Date | null) => (d ? formatWhen(d, tz) : "");
  const k = c.contract;

  let page = pdf.addPage([W, H]);
  let y = H - M;
  const newPage = () => {
    page = pdf.addPage([W, H]);
    y = H - M;
    page.drawText(`${k.title} · certificate, continued`, { x: M, y, size: 9, font: regular, color: muted });
    y -= 28;
  };
  const need = (h: number) => {
    if (y - h < M + 24) newPage();
  };
  // text writes one line, trimmed with an ellipsis to fit `width`.
  const text = (s: string, x: number, size: number, f: PDFFont, color = ink, width = W - M - x) => {
    let t = s;
    while (t.length > 1 && f.widthOfTextAtSize(t, size) > width) t = t.slice(0, -2) + "…";
    page.drawText(t, { x, y, size, font: f, color });
  };

  page.drawCircle({ x: M + 6, y: y + 4, size: 6, color: accent });
  text(c.settings.business_name, M + 20, 11, bold);
  text("Certificate of completion", W - M - bold.widthOfTextAtSize("Certificate of completion", 11), 11, bold, muted);
  y -= 46;
  text(k.title, M, 24, bold);
  y -= 22;
  text(`Signed by ${c.signers.map((r) => r.name).join(", ")}`, M, 11, regular, muted);
  y -= 26;

  const rows: readonly (readonly [string, string])[] = [
    ["Contract ID", k.id],
    ["Sent by", k.owner_email ? `${k.owner_name || k.owner_email} <${k.owner_email}>` : k.owner_name || c.settings.business_name],
    ["Sent", when(k.sent_at)],
    ["Signed by everyone", when(k.signed_at)],
    ["Agreement SHA-256", k.content_sha256],
    ...(k.test ? [["Test", "Yes: a test contract, not for real use"] as const] : []),
    ["Check this file", c.verifyUrl],
  ];
  page.drawRectangle({ x: M, y: y - rows.length * 18 - 14, width: W - 2 * M, height: rows.length * 18 + 22, color: L.rgb(0.97, 0.96, 0.94), borderColor: line, borderWidth: 0.6 });
  y -= 10;
  rows.forEach(([key, v]) => {
    text(key, M + 14, 9, bold, muted);
    text(v, M + 130, key.includes("SHA") ? 8 : 9.5, regular, ink, W - 2 * M - 140);
    y -= 18;
  });
  y -= 28;

  text("Signers", M, 13, bold);
  y -= 14;
  for (const r of c.signers) {
    need(104);
    const top = y;
    page.drawRectangle({ x: M, y: top - 92, width: W - 2 * M, height: 92, borderColor: line, borderWidth: 0.6, color: L.rgb(1, 1, 1) });
    page.drawRectangle({ x: M, y: top - 92, width: 3, height: 92, color: hexRgb(L, signerColor(r.position)) });
    y = top - 20;
    text(r.name, M + 16, 11.5, bold, ink, 250);
    y -= 15;
    text([r.email, r.company_name].filter(Boolean).join(" · ") || "No email", M + 16, 9.5, regular, muted, 250);
    y -= 18;
    text(`Signed ${when(r.signed_at)}`, M + 16, 9, regular, ink, 250);
    y -= 13;
    text(`${r.signature_kind === "typed" ? "Typed" : "Drawn"} signature · ${r.send_email ? "from an emailed link" : "from a shared link"} · IP ${r.ip || "unknown"}`, M + 16, 8.5, regular, muted, 250);
    y -= 12;
    text(deviceName(r.user_agent), M + 16, 8.5, regular, muted, 250);
    if (r.signature) {
      const img = await pdf.embedPng(dataUrlBytes(r.signature));
      const scale = Math.min(190 / img.width, 56 / img.height);
      page.drawImage(img, { x: W - M - 20 - img.width * scale, y: top - 18 - 56 + (56 - img.height * scale) / 2, width: img.width * scale, height: img.height * scale });
      page.drawLine({ start: { x: W - M - 214, y: top - 78 }, end: { x: W - M - 20, y: top - 78 }, thickness: 0.6, color: line });
    }
    y = top - 104;
  }
  y -= 14;

  need(60);
  text("Timeline", M, 13, bold);
  y -= 20;
  const col = { when: M, what: M + 150, who: M + 270, ip: W - M - 80 };
  const head = () => {
    text("When", col.when, 8, bold, muted);
    text("What", col.what, 8, bold, muted);
    text("Who", col.who, 8, bold, muted);
    text("IP address", col.ip, 8, bold, muted);
    y -= 6;
    page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.6, color: line });
    y -= 14;
  };
  head();
  for (const e of c.events) {
    if (y < M + 40) {
      newPage();
      head();
    }
    text(formatWhen(e.at, tz), col.when, 8.5, regular, ink, 145);
    text(ACTION_LABEL[e.action] ?? e.action, col.what, 8.5, bold, ink, 115);
    text(e.actor, col.who, 8.5, regular, ink, col.ip - col.who - 8);
    text(e.ip, col.ip, 8.5, regular, muted, 80);
    // The detail sits under the row, across What and Who, so a long one is not cut short.
    if (e.detail) {
      y -= 11;
      text(e.detail, col.what, 7.5, regular, muted, W - M - col.what);
    }
    y -= 16;
  }
  y -= 10;
  need(50);
  page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.6, color: line });
  y -= 16;
  text(`Audit trail hash ${c.events.at(-1)?.hash ?? ""}`, M, 7.5, regular, muted);
  y -= 12;
  text("Each event's hash covers the one before it, so a changed or missing event shows. Times are in " + tz + ".", M, 7.5, regular, muted);
};
