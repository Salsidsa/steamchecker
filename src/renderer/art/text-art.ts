// Pictures made of dots and of text, drawn on canvases: the slow dithered field behind the window, a word drawn in characters,
// and rings of text going round. Each painter draws one frame when asked; loop.ts asks a few times a second while the window
// is on screen, and never while it sits in the tray.

/** Something drawn on a canvas, a frame at a time. */
export interface Painter {
  /** The canvas changed size. */
  resize(): void;
  paint(time: number): void;
}

let fonts: Promise<void> | null = null;
/**
 * The faces the pictures are drawn in. A face nothing on the page uses (the word's bold) is never fetched by itself, and a
 * canvas would quietly draw in another, so they are asked for before the first picture.
 */
export function fontsReady(): Promise<void> {
  fonts ??= Promise.all(['700 100px "Geist"', '400 9px "Geist Mono"', '500 10px "Geist Mono"'].map((f) => document.fonts.load(f, "AЖ")))
    .then(() => undefined, () => undefined);
  return fonts;
}

/** A 4x4 Bayer matrix: thresholds that turn a grey into a pattern of dots. */
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);

/**
 * Random numbers in [0, 1) for a 256 by 256 grid that repeats, made once from a fixed seed. Looked up rather than worked out
 * (a sine per call was most of a frame), so the pictures can move at 60 frames a second.
 */
const LATTICE = (() => {
  const t = new Float32Array(65536);
  let s = 0x9e3779b9;
  for (let i = 0; i < t.length; i++) {
    s = (s + 0x6d2b79f5) | 0; // mulberry32
    let r = Math.imul(s ^ (s >>> 15), 1 | s);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    t[i] = ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  }
  return t;
})();

/** A repeatable pseudo-random number in [0, 1) for a point of the grid (whole numbers; the grid repeats every 256). */
export const hash = (x: number, y: number): number => LATTICE[((x & 255) << 8) | (y & 255)];
const smooth = (t: number) => t * t * (3 - 2 * t);

/** Value noise: smooth hills and valleys, about one per unit. */
function noise(x: number, y: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), xf = smooth(x - xi), yf = smooth(y - yi);
  const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
  return a + (b - a) * xf + (c - a) * yf + (a - b - c + d) * xf * yf;
}

/**
 * Value noise drifting slowly, thresholded with the Bayer matrix at one dot per `cell` pixels, so it reads as an old screen's
 * dithering. It thins out around the pointer (`point`, in the canvas's own pixels).
 */
export function ditherField(canvas: HTMLCanvasElement, o: { cell?: number; rgb?: [number, number, number]; alpha?: number } = {}): Painter & { point(x: number, y: number): void } {
  const cell = o.cell ?? 3, [r, g, b] = o.rgb ?? [111, 110, 105], alpha = o.alpha ?? 150;
  const ctx = canvas.getContext("2d")!;
  let w = 0, h = 0, img: ImageData | null = null, px = -1e4, py = -1e4;
  /** The cloud on a coarse grid, one value for every GRID dots, smoothed between them. */
  let gw = 0, grid = new Float32Array(0), whole = true, turn = 0;
  /** The pointer's dent, by squared distance in pixels; nothing past REACH. */
  const SPREAD = 9000, REACH = SPREAD * 5, GRID = 4;
  return {
    resize() {
      w = Math.max(1, Math.ceil(canvas.clientWidth / cell));
      h = Math.max(1, Math.ceil(canvas.clientHeight / cell));
      canvas.width = w;
      canvas.height = h;
      img = ctx.createImageData(w, h);
      const d = img.data;
      for (let i = 0; i < d.length; i += 4) { d[i] = r; d[i + 1] = g; d[i + 2] = b; }
      gw = Math.ceil(w / GRID) + 2;
      grid = new Float32Array(gw * (Math.ceil(h / GRID) + 2));
      whole = true;
    },
    point(x, y) {
      px = x;
      py = y;
    },
    paint(time) {
      if (!img) return;
      const t = time / 9000, d = img.data;
      // A frame does the top half or the bottom half, in turn (the whole after a resize): the cloud drifts slowly, so each half
      // changing 30 times a second looks the same, for half the work and half the picture sent to the screen.
      const mid = Math.floor(h / 2), half = whole ? -1 : (turn ^= 1);
      const y0 = half === 1 ? mid : 0, y1 = half === 0 ? mid : h;
      whole = false;
      // The cloud is soft: worked out on the coarse grid and smoothed between its points; the dither threshold stays per dot.
      for (let gy = Math.floor(y0 / GRID), last = Math.floor((y1 - 1) / GRID) + 1; gy <= last; gy++) {
        for (let gx = 0; gx < gw; gx++) {
          const x = gx * GRID, y = gy * GRID;
          grid[gy * gw + gx] = Math.max(0, (0.62 * noise(x / 46 + t, y / 46 - t * 0.6) + 0.38 * noise(x / 17 - t * 1.4, y / 17 + t) - 0.34) * 1.5);
        }
      }
      // The pointer's dent only in the square it can reach.
      const reach = Math.sqrt(REACH) / cell, pcx = px / cell, pcy = py / cell;
      const bx0 = Math.max(0, Math.floor(pcx - reach)), bx1 = Math.min(w, Math.ceil(pcx + reach));
      const by0 = Math.max(y0, Math.floor(pcy - reach)), by1 = Math.min(y1, Math.ceil(pcy + reach));
      for (let y = y0; y < y1; y++) {
        const gy = (y / GRID) | 0, fy = (y - gy * GRID) / GRID, row0 = gy * gw, row1 = row0 + gw, bay = (y & 3) * 4, line = y * w;
        const dented = y >= by0 && y < by1;
        for (let x = 0; x < w; x++) {
          const gx = (x / GRID) | 0, fx = (x - gx * GRID) / GRID;
          const a = grid[row0 + gx], top = a + (grid[row0 + gx + 1] - a) * fx;
          const c = grid[row1 + gx], bottom = c + (grid[row1 + gx + 1] - c) * fx;
          let v = top + (bottom - top) * fy;
          if (dented && x >= bx0 && x < bx1) {
            const dx = x * cell - px, dy = y * cell - py, d2 = dx * dx + dy * dy;
            if (d2 < REACH) v *= 1 - 0.85 * Math.exp(-d2 / SPREAD);
          }
          d[(line + x) * 4 + 3] = v > BAYER[bay + (x & 3)] ? alpha : 0;
        }
      }
      ctx.putImageData(img, 0, 0, 0, y0, w, y1 - y0);
    },
  };
}

/** Canvas pixels per CSS pixel, the board's own zoom included, so letters stay sharp when it is enlarged. */
const sharpness = (c: HTMLCanvasElement) => Math.min(2, (devicePixelRatio || 1) * ((c as { currentCSSZoom?: number }).currentCSSZoom ?? 1));

/** Dark to bright, as characters. */
const RAMP = " .:-=+*#%@";
/** A cell of text: Geist Mono's advance is 0.6 of its size, so a 9 px font fills 5.4 px across. */
const FONT_PX = 9, CW = FONT_PX * 0.6, CH = 9;

/** What a word in characters is drawn from, in the canvas's own pixels. */
export interface WordScene {
  word: string;
  /** The band the word fills: as wide as the canvas, its capitals centred and as tall as the band allows. */
  band: { top: number; height: number };
  /** A crosshair, where there is one (the middle of the rings). */
  mark: { x: number; y: number; r: number } | null;
}

/** How often the grain between the characters changes (ms). */
const GRAIN_MS = 700;

/**
 * A word, and a crosshair, drawn in characters: the shape is drawn off screen at one pixel per cell of text, then each cell
 * gets the character as bright as that bit of the shape. The shape's characters are drawn bright and the grain around them
 * faint, so the dots behind don't eat the word. The characters are set off screen only when the grain changes; each frame
 * puts them up and lays a light over them that passes slowly, so the word can move at the screen's rate for next to nothing.
 */
export function asciiWord(canvas: HTMLCanvasElement, scene: () => WordScene, lines = 0): Painter & { reshape(): void } {
  // The size of a character's cell: smaller in a low canvas, so there are `lines` of them and the word still reads.
  let cw = CW, ch = CH, k = 1;
  const ctx = canvas.getContext("2d")!, src = document.createElement("canvas"), sctx = src.getContext("2d", { willReadFrequently: true })!;
  const text = document.createElement("canvas"), tctx = text.getContext("2d")!, lit = document.createElement("canvas"), lctx = lit.getContext("2d")!;
  let cols = 0, rows = 0, dpr = 1, shape: Uint8ClampedArray | null = null, setFor = -1;
  /** The characters for this beat of the grain, into `text`. */
  const set = (beat: number) => {
    if (!shape) return;
    tctx.setTransform(1, 0, 0, 1, 0, 0);
    tctx.clearRect(0, 0, text.width, text.height);
    tctx.setTransform(dpr * k, 0, 0, dpr * k, 0, 0);
    tctx.font = `400 ${FONT_PX}px "Geist Mono", monospace`;
    tctx.textBaseline = "top";
    for (let y = 0; y < rows; y++) {
      let bright = "", faint = "";
      for (let x = 0; x < cols; x++) {
        const s = shape[(y * cols + x) * 4] / 255;
        const v = Math.min(0.999, s * 0.9 + hash(x, y + beat) * 0.12 * (s > 0.05 ? 1 : 0.35));
        const ch = RAMP[Math.floor(v * RAMP.length)];
        if (s > 0.25) { bright += ch; faint += " "; } else { bright += " "; faint += ch; }
      }
      tctx.fillStyle = "rgba(236,235,230,.62)";
      tctx.fillText(bright, 0, y * CH);
      tctx.fillStyle = "rgba(236,235,230,.16)";
      tctx.fillText(faint, 0, y * CH);
    }
    setFor = beat;
  };
  const reshape = () => {
    if (!cols || !rows) return;
    const s = scene();
    sctx.fillStyle = "#000";
    sctx.fillRect(0, 0, cols, rows);
    sctx.fillStyle = "#fff";
    sctx.textBaseline = "alphabetic";
    // A cell is taller than wide, so the word is squashed to match and reads with its own proportions.
    const squash = cw / ch, bandTop = s.band.top / ch, band = s.band.height / ch;
    if (s.word && band > 0) {
      sctx.save();
      sctx.scale(1, squash);
      sctx.font = "700 100px Geist, sans-serif";
      const m = sctx.measureText(s.word), capRows = (m.actualBoundingBoxAscent / 100) * squash;
      const size = Math.min((cols * 0.94 / m.width) * 100, (band * 0.84) / capRows);
      sctx.font = `700 ${size}px Geist, sans-serif`;
      sctx.fillText(s.word, 1, (bandTop + (band + capRows * size) / 2) / squash);
      sctx.restore();
    }
    if (s.mark) {
      const cx = s.mark.x / cw, cy = s.mark.y / ch, R = s.mark.r / ch;
      sctx.strokeStyle = "#fff";
      sctx.lineWidth = 1.2;
      sctx.beginPath();
      sctx.ellipse(cx, cy, (R * ch) / cw, R, 0, 0, Math.PI * 2);
      sctx.stroke();
      sctx.beginPath();
      sctx.moveTo(cx - R * 2.3, cy); sctx.lineTo(cx - R * 0.5, cy); sctx.moveTo(cx + R * 0.5, cy); sctx.lineTo(cx + R * 2.3, cy);
      sctx.moveTo(cx, cy - R * 1.3); sctx.lineTo(cx, cy - R * 0.3); sctx.moveTo(cx, cy + R * 0.3); sctx.lineTo(cx, cy + R * 1.3);
      sctx.stroke();
    }
    shape = sctx.getImageData(0, 0, cols, rows).data;
    setFor = -1;
  };
  return {
    resize() {
      dpr = sharpness(canvas);
      const w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
      canvas.width = text.width = lit.width = w;
      canvas.height = text.height = lit.height = h;
      k = lines ? Math.max(0.5, Math.min(1, canvas.clientHeight / (lines * CH))) : 1;
      cw = CW * k;
      ch = CH * k;
      cols = Math.floor(canvas.clientWidth / cw);
      rows = Math.floor(canvas.clientHeight / ch);
      src.width = Math.max(1, cols);
      src.height = Math.max(1, rows);
      reshape();
    },
    reshape,
    paint(time) {
      if (!shape || !cols || !rows) return; // squeezed to nothing for now
      const beat = Math.floor(time / GRAIN_MS);
      if (beat !== setFor) set(beat);
      const w = canvas.width, h = canvas.height;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(text, 0, 0);
      // The light: a band across the word, slanted, where x/w + 0.35 y/h is near `sweep`. The characters under it are drawn a
      // second time, faded out to its edges, so they show brighter.
      const sweep = ((time / 5200) % 1.6) - 0.3, gx = 1 / w, gy = 0.35 / h, g2 = gx * gx + gy * gy;
      const at = (u: number): [number, number] => [(u * gx) / g2, (u * gy) / g2];
      const [x0, y0] = at(sweep - 0.25), [x1, y1] = at(sweep + 0.25);
      const band = lctx.createLinearGradient(x0, y0, x1, y1);
      band.addColorStop(0, "rgba(0,0,0,0)");
      band.addColorStop(0.5, "rgba(0,0,0,.9)");
      band.addColorStop(1, "rgba(0,0,0,0)");
      lctx.globalCompositeOperation = "copy";
      lctx.drawImage(text, 0, 0);
      lctx.globalCompositeOperation = "destination-in";
      lctx.fillStyle = band;
      lctx.fillRect(0, 0, w, h);
      ctx.drawImage(lit, 0, 0);
    },
  };
}

/**
 * Text going round: as many rings of `phrase` as fit a line apart, each turning at its own pace and broken in places, brighter
 * towards the edge. Each ring is lettered once, off screen; a frame only turns the rings.
 */
export function textRings(canvas: HTMLCanvasElement, phrase: string, whole = false): Painter {
  const ctx = canvas.getContext("2d")!;
  let size = 0, rings: { picture: HTMLCanvasElement; period: number }[] = [];
  return {
    resize() {
      const dpr = sharpness(canvas), s = canvas.clientWidth;
      size = Math.round(s * dpr);
      canvas.width = canvas.height = size;
      const inner = 16, outer = s / 2 - 6, count = Math.max(2, Math.min(6, Math.floor((outer - inner) / 12) + 1));
      rings = Array.from({ length: count }, (_, k) => {
        const picture = document.createElement("canvas"), c = picture.getContext("2d")!;
        picture.width = picture.height = size;
        c.setTransform(dpr, 0, 0, dpr, size / 2, size / 2);
        c.font = '500 10px "Geist Mono", monospace';
        c.textAlign = "center";
        c.textBaseline = "middle";
        c.fillStyle = `rgba(236,235,230,${whole ? 0.26 + 0.09 * k : 0.12 + 0.07 * k})`;
        const r = inner + (k * (outer - inner)) / (count - 1), n = Math.floor((2 * Math.PI * r) / 8.2);
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2;
          if (!whole && Math.sin(a * 2 + k) < -0.55 + k * 0.05) continue; // worn in places
          c.save();
          c.rotate(a);
          c.translate(0, -r);
          c.fillText(phrase[(i + k * 7) % phrase.length], 0, 0);
          c.restore();
        }
        return { picture, period: (22000 + k * 7000) * (k % 2 ? -1 : 1) };
      });
    },
    paint(time) {
      if (!size) return;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, size, size);
      for (const { picture, period } of rings) {
        const a = (time / period) * Math.PI * 2, cos = Math.cos(a), sin = Math.sin(a);
        ctx.setTransform(cos, sin, -sin, cos, size / 2, size / 2);
        ctx.drawImage(picture, -size / 2, -size / 2);
      }
    },
  };
}
