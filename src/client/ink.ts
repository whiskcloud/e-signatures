export type Bounds = Readonly<{ x0: number; y0: number; x1: number; y1: number }>;

const coveredBounds = (rgba: Uint8ClampedArray, width: number, height: number): Bounds =>
  rgba.reduce<Bounds>(
    (b, alpha, i) => {
      if (i % 4 !== 3 || alpha <= 8) return b;
      const x = ((i - 3) / 4) % width;
      const y = Math.floor((i - 3) / 4 / width);
      return { x0: Math.min(b.x0, x), x1: Math.max(b.x1, x), y0: Math.min(b.y0, y), y1: Math.max(b.y1, y) };
    },
    { x0: width, y0: height, x1: -1, y1: -1 },
  );

export const inkBounds = (rgba: Uint8ClampedArray, width: number, height: number): Bounds | undefined => {
  const bounds = coveredBounds(rgba, width, height);
  return bounds.x1 < 0 ? undefined : bounds;
};

type Point = Readonly<{ x: number; y: number; t: number }>;
export type Pen = Point & Readonly<{ w: number }>;

export const penDown = (p: Point): Pen => ({ ...p, w: 2.6 });

export const penWidth = (from: Pen, to: Point) => {
  const speed = Math.hypot(to.x - from.x, to.y - from.y) / Math.max(1, to.t - from.t);
  return Math.max(1.4, Math.min(3.2, from.w * 0.7 + (3.4 - speed * 1.4) * 0.3));
};

export const strokeTo = (last: Pen, p: Point) => {
  const w = penWidth(last, p);
  return { width: w, mid: { x: (last.x + p.x) / 2, y: (last.y + p.y) / 2 }, next: { ...p, w } };
};

export const pointIn = (box: Readonly<{ left: number; top: number }>, e: Readonly<{ clientX: number; clientY: number; timeStamp: number }>): Point => ({
  x: e.clientX - box.left,
  y: e.clientY - box.top,
  t: e.timeStamp,
});

type Size = Readonly<{ width: number; height: number }>;

export const padResize = (canvas: Size, box: Size, pixelRatio: number) => {
  const dpr = Math.min(pixelRatio || 1, 3);
  const width = Math.round(box.width * dpr);
  const height = Math.round(box.height * dpr);
  return canvas.width === width && canvas.height === height ? undefined : { dpr, width, height };
};

export const cropAround = ({ x0, y0, x1, y1 }: Bounds, margin = 6) => ({ x: x0 - margin, y: y0 - margin, width: x1 - x0 + 2 * margin, height: y1 - y0 + 2 * margin });

export const shrunk = ({ width, height }: Size, widest = 600): Size | undefined => (width <= widest ? undefined : { width: widest, height: Math.round((height * widest) / width) });
