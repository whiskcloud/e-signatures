import { agreementOps, certificateOps, footerOps, type Certificate, type Fonts, type Op, type Rgb } from "./pdflayout.js";

type Paint<K extends Op["kind"]> = Extract<Op, { kind: K }>;

export const textOptions = <C, A, F>(o: Paint<"text">, font: F, color: C, degrees: (angle: number) => A) => ({
  x: o.x,
  y: o.y,
  size: o.size,
  font,
  color,
  ...(o.rotate ? { opacity: o.opacity, rotate: degrees(o.rotate) } : {}),
});

export const boxOptions = <C>({ x, y, width, height, fill, border, borderWidth }: Paint<"box">, rgb: (color: Rgb) => C) => ({
  x,
  y,
  width,
  height,
  ...(fill ? { color: rgb(fill) } : {}),
  ...(border ? { borderColor: rgb(border), borderWidth } : {}),
});

const pageCount = (ops: readonly Op[]) => ops.filter((op) => op.kind === "page").length;

export const documentOps = (c: Certificate, fonts: Fonts) => {
  const agreement = agreementOps(c, fonts);
  const body = [...agreement, ...certificateOps(c, fonts)];
  const agreementPages = pageCount(agreement);
  const total = pageCount(body);
  const footers = Array.from({ length: total }, (_, page) => footerOps(page, agreementPages, total, c.contract.id, fonts).map((op) => ({ page, op }))).flat();
  return { body, footers };
};
