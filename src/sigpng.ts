import { crc32, deflateSync } from "node:zlib";

type Pt = readonly [number, number];
type Shape = readonly (readonly [u: number, v: number, jittered?: true])[];

const step = (h: number) => Math.imul(h ^ (h >>> 15), 2246822507) >>> 0;
const rolls = (seed: string, count: number): readonly number[] => {
  const start = [...seed].reduce((a, ch) => Math.imul(a ^ ch.charCodeAt(0), 2654435761) >>> 0, 2166136261);
  return Array.from({ length: count }).reduce<readonly number[]>((states) => [...states, step(states.at(-1) ?? start)], []).map((h) => (h >>> 8) / 16777216);
};

const shapeOf = (ch: string, first: boolean): Shape => {
  if (first) return [[0, 0.1], [0.15, 0.95, true], [0.45, 1, true], [0.3, 0.2], [0.05, 0.35], [0.7, 0.3, true], [1, 0.05]];
  if (/[bdfhklt]/i.test(ch)) return [[0, 0.05], [0.35, 0.95, true], [0.55, 0.9], [0.4, 0.1], [0.75, 0.25, true], [1, 0.02]];
  if (/[gjpqy]/i.test(ch)) return [[0, 0.3, true], [0.45, 0.35], [0.5, -0.5, true], [0.25, -0.4], [0.6, 0.05], [1, 0.08]];
  if (/[aceo]/i.test(ch)) return [[0, 0.1], [0.55, 0.38, true], [0.25, 0.4], [0.2, 0.08], [0.6, 0.12], [1, 0.05]];
  return [[0, 0.05], [0.25, 0.36, true], [0.45, 0.06], [0.7, 0.34, true], [1, 0.04]];
};

const jitters = (shape: Shape) => shape.filter(([, , jittered]) => jittered).length;

const letter = (shape: Shape, own: readonly number[]): readonly Pt[] => {
  const jittered = shape.flatMap(([, , j], i) => (j ? [i] : []));
  return shape.map(([u, v, j], i): Pt => (j ? [u, v + (own[jittered.indexOf(i)] - 0.5) * 0.12] : [u, v]));
};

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

type Pen = Readonly<{ x: number; used: number; pts: readonly Pt[] }>;

const penPath = (name: string, w: number, h: number): readonly (readonly Pt[])[] => {
  const words = name.trim().split(/\s+/).slice(0, 3);
  const units = words.reduce((n, wd) => n + Math.min(wd.length, 9) * 0.62 + 0.6, 0);
  const cell = Math.min(h * 0.42, (w - 30) / Math.max(units, 3));
  const base = h * 0.66;
  const size = h * 0.5;
  const toPx = ([u, v]: Pt, x0: number, cw: number): Pt => [x0 + u * cw + v * size * 0.28, base - v * size];
  const roll = rolls(name, 8 * 9 * words.length + 1);

  const write = (word: string, from: Readonly<{ x: number; used: number }>): Pen => {
    const pen = [...word.slice(0, 9)].reduce<Pen>((p, ch, i) => {
      const shape = shapeOf(ch, i === 0);
      const cw = cell * (i === 0 ? 1.1 : 0.62) * (0.9 + roll[p.used] * 0.2);
      const out = letter(shape, roll.slice(p.used + 1)).map((pt) => toPx(pt, p.x, cw));
      return { x: p.x + cw, used: p.used + 1 + jitters(shape), pts: [...p.pts, ...(i === 0 ? out : out.slice(1))] };
    }, { ...from, pts: [] });
    return { x: pen.x + cell * 0.6, used: pen.used, pts: smooth(pen.pts) };
  };
  const written = words.reduce<readonly Pen[]>((done, word) => [...done, write(word, done.at(-1) ?? { x: 14, used: 0 })], []);
  const last = written.at(-1) ?? { x: 14, used: 0 };
  const end = last.x - cell * 0.6;
  const flourish = smooth([[end - cell * 0.2, base + 4], [end + 6, base + size * 0.18], [w * 0.45, base + size * 0.3], [18, base + size * 0.22 + roll[last.used] * 4]], 12);
  return [...written.map((p) => p.pts), flourish];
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

type Segment = Readonly<{ a: Pt; b: Pt; x0: number; x1: number; y0: number; y1: number }>;

const segmentsOf = (strokes: readonly (readonly Pt[])[]): readonly Segment[] =>
  strokes.flatMap((pts) =>
    pts.slice(1).map((b, i) => {
      const a = pts[i];
      const [x0, x1] = [Math.floor(Math.min(a[0], b[0]) - 3), Math.ceil(Math.max(a[0], b[0]) + 3)];
      const [y0, y1] = [Math.floor(Math.min(a[1], b[1]) - 3), Math.ceil(Math.max(a[1], b[1]) + 3)];
      return { a, b, x0, x1, y0, y1 };
    }),
  );

const PEN_WIDTH = 2.6;

const coverAt = (near: readonly Segment[], x: number, y: number) =>
  near.reduce((most, s) => (x < s.x0 || x > s.x1 ? most : Math.max(most, Math.min(1, PEN_WIDTH / 2 + 0.5 - distToSegment([x + 0.5, y + 0.5], s.a, s.b)))), 0);

const scanline = (segments: readonly Segment[], w: number, y: number) => {
  const near = segments.filter((s) => y >= s.y0 && y <= s.y1);
  const pixels = Array.from({ length: w }, (_, x) => [0x12, 0x16, 0x33, Math.round(Math.fround(coverAt(near, x, y)) * 255)]);
  return Buffer.from([0, ...pixels.flat()]);
};

const u32 = (n: number) => {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(n, 0);
  return bytes;
};

export const signaturePng = (name: string, w = 480, h = 140): string => {
  const segments = segmentsOf(penPath(name, w, h));
  const raw = Buffer.concat(Array.from({ length: h }, (_, y) => scanline(segments, w, y)));
  const ihdr = Buffer.concat([u32(w), u32(h), Buffer.from([8, 6, 0, 0, 0])]);
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", new Uint8Array())]);
  return `data:image/png;base64,${png.toString("base64")}`;
};
