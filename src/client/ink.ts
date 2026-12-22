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

export const penWidth = (from: Readonly<{ x: number; y: number; t: number; w: number }>, to: Readonly<{ x: number; y: number; t: number }>) => {
  const speed = Math.hypot(to.x - from.x, to.y - from.y) / Math.max(1, to.t - from.t);
  return Math.max(1.4, Math.min(3.2, from.w * 0.7 + (3.4 - speed * 1.4) * 0.3));
};
