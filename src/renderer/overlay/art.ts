// The page's drawings, all made here: streaks of pixels, dithering, thorns and the falling backdrop. Every one is drawn once and
// then at most moved or swapped, so none of it costs the game frames.

/** The same numbers every time for the same seed, so a player's drawing stays theirs. */
export function rng(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const seedOf = (s: string): number => [...s].reduce((h, c) => Math.imul(h ^ c.codePointAt(0)!, 16777619), 2166136261);

function surface(c: HTMLCanvasElement): CanvasRenderingContext2D | null {
  const k = Math.max(1, Math.round(devicePixelRatio));
  c.width = c.clientWidth * k;
  c.height = c.clientHeight * k;
  const g = c.getContext("2d");
  g?.scale(k, k);
  return g;
}

const DOT = 2;
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

/** Ordered dither, its density running from `from` to `to` across the canvas. */
export function dither(c: HTMLCanvasElement, from: number, to: number): void {
  const g = surface(c), w = c.clientWidth, h = c.clientHeight;
  if (!g) return;
  g.fillStyle = "#fff";
  for (let y = 0; y < h / DOT; y++)
    for (let x = 0; x < w / DOT; x++)
      if ((BAYER[(y % 4) * 4 + (x % 4)] + 0.5) / 16 < from + (to - from) * ((x * DOT) / w)) g.fillRect(x * DOT, y * DOT, DOT, DOT);
}

/** Streaks pulled up and down out of a shape; `edge` gives its top and bottom at each x, or null where there is none. */
export function streaks(c: HTMLCanvasElement, seed: number, edge: (x: number) => [number, number] | null, reach: number, color: string): void {
  const g = surface(c), r = rng(seed);
  if (!g) return;
  g.fillStyle = color;
  let clump = 0.3;
  for (let x = 0; x < c.clientWidth; x += DOT) {
    if (r() < 0.12) clump = r() * r();
    const e = edge(x);
    if (!e) continue;
    for (const dir of [-1, 1]) {
      if (r() > 0.25 + clump) continue;
      const length = reach * (0.12 + clump * 0.9) * r();
      for (let d = 0; d < length; d += DOT)
        if (r() > 0.1 + (d / reach) * 0.75) g.fillRect(x, dir < 0 ? e[0] - d - DOT : e[1] + d, DOT, DOT);
    }
  }
}

/** Where a line of text has ink, for streaks: drawn aside and read back. */
export function inkOf(text: string, font: string, width: number, height: number, baseline: number): (x: number) => [number, number] | null {
  const c = document.createElement("canvas");
  c.width = Math.max(1, width);
  c.height = Math.max(1, height);
  const g = c.getContext("2d", { willReadFrequently: true });
  if (!g) return () => null;
  g.font = font;
  g.textAlign = "center";
  g.fillText(text, width / 2, baseline);
  const { data } = g.getImageData(0, 0, c.width, c.height);
  return (x) => {
    let top = -1, bottom = -1;
    for (let y = 0; y < c.height; y++)
      if (data[(y * c.width + x) * 4 + 3] > 90) {
        if (top < 0) top = y;
        bottom = y;
      }
    return top < 0 ? null : [top, bottom];
  };
}

/** The height of the backdrop's picture, after which it repeats. */
export const FALL = 512;

/** The backdrop: columns of grey pixels, as high as the canvas, that meet themselves again every FALL pixels. */
export function drawFall(c: HTMLCanvasElement): void {
  const tile = document.createElement("canvas"), r = rng(11), w = c.clientWidth;
  tile.width = Math.max(1, w);
  tile.height = FALL;
  const t = tile.getContext("2d");
  if (!t) return;
  let clump = 0.2;
  for (let x = 0; x < w; x += DOT) {
    if (r() < 0.07) clump = r() ** 3;
    if (r() > 0.12 + clump) continue;
    for (let n = 1 + Math.floor(clump * 3); n > 0; n--) {
      const y = Math.floor((r() * FALL) / DOT) * DOT, length = 24 + r() * 190 * (0.3 + clump), tone = 26 + Math.floor(r() * 30);
      t.fillStyle = `rgb(${tone},${tone},${tone})`;
      for (let d = 0; d < length; d += DOT) if (r() > 0.15 + (d / length) * 0.75) t.fillRect(x, (y - d + FALL * 2) % FALL, DOT, DOT);
    }
  }
  c.width = w;
  c.height = c.clientHeight;
  const g = c.getContext("2d"), pattern = g?.createPattern(tile, "repeat");
  if (!g || !pattern) return;
  g.fillStyle = pattern;
  g.fillRect(0, 0, c.width, c.height);
}

/** A faint grid under everything, with noise along its lines. */
export function drawGrid(c: HTMLCanvasElement): void {
  const g = surface(c), r = rng(7), w = c.clientWidth, h = c.clientHeight;
  if (!g) return;
  g.fillStyle = "#2b2b2b";
  for (let y = 40; y < h; y += 96)
    for (let x = 0; x < w; x += 3) {
      g.fillRect(x, y, 2, 1);
      if (r() < 0.16) g.fillRect(x, y + (r() - 0.5) * 14, r() * 16, 1);
    }
  for (let x = 30; x < w; x += 96) g.fillRect(x, 0, 1, h);
}

/** A thorn: a curved horn from a base `w` wide to a point. */
function horn(x: number, y: number, length: number, angle: number, bend: number, w: number): string {
  const c = Math.cos(angle), s = Math.sin(angle), f = (n: number) => n.toFixed(1);
  const at = (along: number, aside: number) => `${f(x + c * length * along - s * aside)} ${f(y + s * length * along + c * aside)}`;
  return `M${at(0, -w)} Q${at(0.55, -w * 0.7 - bend * 0.1)} ${at(1, bend)} Q${at(0.5, w * 0.9 + bend * 0.12)} ${at(0, w)} Z`;
}

/** The thorn vine, 364 by 84 around its middle: the right half's paths (the left is its mirror) and the centre's. */
export function vine(seed: number): { stems: string[]; half: string[]; centre: string[] } {
  const r = rng(seed), H = 42, at = (x: number) => H + Math.sin(x / 13) * 2.6, half: string[] = [];
  let a = `M0 ${H}`, b = a;
  for (let x = 4; x <= 150; x += 4) {
    a += ` L${x} ${(at(x) - 2.4 * Math.sin(x / 7)).toFixed(1)}`;
    b += ` L${x} ${(at(x) + 2.4 * Math.sin(x / 7)).toFixed(1)}`;
  }
  for (let x = 20, i = 0; x < 146; x += 13 + r() * 10, i++) {
    const up = i % 2 ? 1 : -1, length = 22 + r() * 24;
    half.push(horn(x, at(x), length, up * (0.35 + r() * 0.45), up * (9 + r() * 12), 2.7));
    if (r() > 0.4) half.push(horn(x + 4, at(x), length * 0.55, Math.PI - up * (0.5 + r() * 0.4), -up * (4 + r() * 5), 2.1));
  }
  half.push(horn(148, H, 34, -1, 15, 2.8), horn(148, H, 34, 1, -15, 2.8), horn(144, H, 24, -0.5, -10, 2.8), horn(144, H, 24, 0.5, 10, 2.8));
  return {
    stems: [a, b], half,
    centre: [horn(4, H + 2, 34, -0.35, -20, 3.4), horn(-4, H + 2, 34, Math.PI + 0.35, 20, 3.4), horn(0, H, 40, -Math.PI / 2, 0, 3.6), horn(0, H, 38, Math.PI / 2, 0, 3.6)],
  };
}
