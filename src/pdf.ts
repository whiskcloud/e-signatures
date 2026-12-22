//purity:shell
import { readFile } from "node:fs/promises";
import { agreementOps, certificateOps, footerOps, H, W, type Certificate, type Op, type Rgb, type Style } from "./pdflayout.js";
import { fontkit, pdfLib } from "./pdflib.js";

type PdfLib = typeof import("pdf-lib");
type PDFPage = import("pdf-lib").PDFPage;
type PDFFont = import("pdf-lib").PDFFont;
type PDFDocument = import("pdf-lib").PDFDocument;

export type { Certificate };

const fontFile = async (file: string) =>
  readFile(new URL(`./fonts/${file}`, import.meta.url)).catch(() =>
    readFile(new URL(`../node_modules/@expo-google-fonts/figtree/${file.replace(/^Figtree_|\.ttf$/g, "")}/${file}`, import.meta.url)),
  );

type Painters = { [K in Op["kind"]]: (op: Extract<Op, { kind: K }>) => unknown };

const painter = (L: PdfLib, pdf: PDFDocument, fonts: Readonly<Record<Style, PDFFont>>) => {
  const rgb = ([r, g, b]: Rgb) => L.rgb(r, g, b);
  return (op: Op, page: () => PDFPage) => {
    const painters: Painters = {
      page: () => pdf.addPage([W, H]),
      text: ({ text, x, y, size, font, color, opacity, rotate }) =>
        page().drawText(text, { x, y, size, font: fonts[font], color: rgb(color), ...(rotate ? { opacity, rotate: L.degrees(rotate) } : {}) }),
      box: ({ x, y, width, height, fill, border, borderWidth }) =>
        page().drawRectangle({ x, y, width, height, ...(fill ? { color: rgb(fill) } : {}), ...(border ? { borderColor: rgb(border), borderWidth } : {}) }),
      circle: ({ x, y, size, color }) => page().drawCircle({ x, y, size, color: rgb(color) }),
      line: ({ start, end, thickness, color }) => page().drawLine({ start, end, thickness, color: rgb(color) }),
      image: async ({ png, x, y, width, height }) => page().drawImage(await pdf.embedPng(png), { x, y, width, height }),
    };
    return (painters[op.kind] as (o: Op) => unknown)(op);
  };
};

export const contractPdf = async (c: Certificate): Promise<Uint8Array> => {
  const L = await pdfLib();
  const pdf = await L.PDFDocument.create();
  pdf.registerFontkit(await fontkit());
  const [r, b, i] = await Promise.all([fontFile("Figtree_400Regular.ttf"), fontFile("Figtree_600SemiBold.ttf"), fontFile("Figtree_400Regular_Italic.ttf")]);
  const fonts = { regular: await pdf.embedFont(r, { subset: true }), bold: await pdf.embedFont(b, { subset: true }), italic: await pdf.embedFont(i, { subset: true }) };
  const paint = painter(L, pdf, fonts);
  const lastPage = () => pdf.getPage(pdf.getPageCount() - 1);
  for (const op of agreementOps(c, fonts)) await paint(op, lastPage);
  const agreementPages = pdf.getPageCount();
  for (const op of certificateOps(c, fonts)) await paint(op, lastPage);
  for (const [n, page] of pdf.getPages().entries()) for (const op of footerOps(n, agreementPages, pdf.getPageCount(), c.contract.id, fonts)) await paint(op, () => page);
  pdf.setTitle(c.contract.title);
  pdf.setProducer(`${c.settings.business_name} (runs on Whisk)`);
  pdf.setModificationDate(c.contract.signed_at ?? new Date());
  return pdf.save();
};
