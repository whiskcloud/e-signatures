// Handwriting-like signatures for the sample documents, drawn as PNGs without a browser: a pen
// path made from the person's name, rasterized with soft edges and encoded by hand. Real
// signatures come from the signing page; this only makes the samples look real.
import { crc32, deflateSync } from "node:zlib";

type Pt = readonly [number, number];

// A small deterministic random source, so a name always gives the same signature.
const rng = (seed: string) => {
  let h = [...seed].reduce((a, ch) => Math.imul(a ^ ch.charCodeAt(0), 2654435761) >>> 0, 2166136261);
  return () => ((h = Math.imul(h ^ (h >>> 15), 2246822507) >>> 0), (h >>> 8) / 16777216);
};

// Control points for one letter, from its shape: tall letters loop up, letters with tails loop
// down, round letters circle, the rest are humps. x runs along the line, y is up from it.
const letter = (ch: string, i: number, r: () => number): readonly Pt[] => {
  const j = () => (r() - 0.5) * 0.12;
  if (i === 0) return [[0, 0.1], [0.15, 0.95 + j()], [0.45, 1 + j()], [0.3, 0.2], [0.05, 0.35], [0.7, 0.3 + j()], [1, 0.05]];
  if (/[bdfhklt]/i.test(ch)) return [[0, 0.05], [0.35, 0.95 + j()], [0.55, 0.9], [0.4, 0.1], [0.75, 0.25 + j()], [1, 0.02]];
  if (/[gjpqy]/i.test(ch)) return [[0, 0.3 + j()], [0.45, 0.35], [0.5, -0.5 + j()], [0.25, -0.4], [0.6, 0.05], [1, 0.08]];
  if (/[aceo]/i.test(ch)) return [[0, 0.1], [0.55, 0.38 + j()], [0.25, 0.4], [0.2, 0.08], [0.6, 0.12], [1, 0.05]];
  return [[0, 0.05], [0.25, 0.36 + j()], [0.45, 0.06], [0.7, 0.34 + j()], [1, 0.04]];
};

// Catmull-Rom through the points, so the pen moves smoothly.
const smooth = (pts: readonly Pt[], steps = 8): readonly Pt[] =>
  pts.length < 3
    ? pts
    : pts.slice(0, -1).flatMap((p1, i) => {
        const p0 = pts[i - 1] ?? p1;
        const p2 = pts[i + 1];
        const p3 = pts[i + 2] ?? p2;
        return Array.from({ length: steps }, (_, k): Pt => {
          const t = k / steps;
          const t2 = t * t;
          const t3 = t2 * t;
          const f = (a: number, b: number, c: number, d: number) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
          return [f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])];
        });
      });

// penPath: each word one stroke of joined letters, slanted forward, with an underline flourish.
const penPath = (name: string, w: number, h: number): readonly (readonly Pt[])[] => {
  const r = rng(name);
  const words = name.trim().split(/\s+/).slice(0, 3);
  const units = words.reduce((n, wd) => n + Math.min(wd.length, 9) * 0.62 + 0.6, 0);
  const cell = Math.min(h * 0.42, (w - 30) / Math.max(units, 3));
  const base = h * 0.66;
  const size = h * 0.5;
  let x = 14;
  const toPx = ([u, v]: Pt, x0: number, cw: number): Pt => [x0 + u * cw + v * size * 0.28, base - v * size];
  const strokes = words.map((word, wi) => {
    const letters = [...word.slice(0, 9)];
    const pts = letters.flatMap((ch, i) => {
      const cw = cell * (i === 0 ? 1.1 : 0.62) * (0.9 + r() * 0.2);
      const out = letter(ch, i === 0 && wi === 0 ? 0 : i === 0 ? 0 : 1 + i, r).map((p) => toPx(p, x, cw));
      x += cw;
      return i === 0 ? out : out.slice(1);
    });
    x += cell * 0.6;
    return smooth(pts);
  });
  const end = x - cell * 0.6;
  const flourish = smooth([[end - cell * 0.2, base + 4], [end + 6, base + size * 0.18], [w * 0.45, base + size * 0.3], [18, base + size * 0.22 + r() * 4]], 12);
  return [...strokes, flourish];
};

const distToSegment = ([px, py]: Pt, [ax, ay]: Pt, [bx, by]: Pt) => {
  const dx = bx - ax;
  const dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
};

const chunk = (type: string, data: Uint8Array) => {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0);
  return Buffer.concat([head, data, crc]);
};

// signaturePng answers a data URL of a transparent PNG with the name "signed" in dark ink.
export const signaturePng = (name: string, w = 480, h = 140): string => {
  const strokes = penPath(name, w, h);
  const width = 2.6;
  const alpha = new Float32Array(w * h);
  strokes.forEach((pts) =>
    pts.slice(1).forEach((b, i) => {
      const a = pts[i];
      const [x0, x1] = [Math.floor(Math.min(a[0], b[0]) - 3), Math.ceil(Math.max(a[0], b[0]) + 3)];
      const [y0, y1] = [Math.floor(Math.min(a[1], b[1]) - 3), Math.ceil(Math.max(a[1], b[1]) + 3)];
      for (let y = Math.max(0, y0); y <= Math.min(h - 1, y1); y++)
        for (let x = Math.max(0, x0); x <= Math.min(w - 1, x1); x++) {
          const cover = Math.max(0, Math.min(1, width / 2 + 0.5 - distToSegment([x + 0.5, y + 0.5], a, b)));
          if (cover > alpha[y * w + x]) alpha[y * w + x] = cover;
        }
    }),
  );
  // Each row: a filter byte (0), then RGBA pixels in ink #121633.
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const o = y * (w * 4 + 1) + 1 + x * 4;
      raw[o] = 0x12;
      raw[o + 1] = 0x16;
      raw[o + 2] = 0x33;
      raw[o + 3] = Math.round(alpha[y * w + x] * 255);
    }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", new Uint8Array())]);
  return `data:image/png;base64,${png.toString("base64")}`;
};
