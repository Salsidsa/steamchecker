// Pictures made of dots and of text, drawn on canvases: the slow dithered field behind the window, a word drawn in characters,
// and rings of text going round. Each painter draws one frame when asked; loop.ts asks a few times a second while the window
// is on screen, and never while it sits in the tray.

/** Something drawn on a canvas, a frame at a time. */
export interface Painter {
  /** The canvas changed size. */
  resize(): void;
  paint(time: number): void;
}

/** A 4x4 Bayer matrix: thresholds that turn a grey into a pattern of dots. */
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);

/** A repeatable pseudo-random number in [0, 1) for a point of the grid. */
export const hash = (x: number, y: number): number => {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
};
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
  return {
    resize() {
      w = Math.max(1, Math.ceil(canvas.clientWidth / cell));
      h = Math.max(1, Math.ceil(canvas.clientHeight / cell));
      canvas.width = w;
      canvas.height = h;
      img = ctx.createImageData(w, h);
    },
    point(x, y) {
      px = x;
      py = y;
    },
    paint(time) {
      if (!img) return;
      const t = time / 9000, d = img.data;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        let v = 0.62 * noise(x / 46 + t, y / 46 - t * 0.6) + 0.38 * noise(x / 17 - t * 1.4, y / 17 + t);
        v = Math.max(0, (v - 0.34) * 1.5);
        const dx = x * cell - px, dy = y * cell - py;
        v *= 1 - 0.85 * Math.exp(-(dx * dx + dy * dy) / 9000);
        const i = (y * w + x) * 4;
        d[i] = r; d[i + 1] = g; d[i + 2] = b;
        d[i + 3] = v > BAYER[(y & 3) * 4 + (x & 3)] ? alpha : 0;
      }
      ctx.putImageData(img, 0, 0);
    },
  };
}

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

/**
 * A word, and a crosshair, drawn in characters: the shape is drawn off screen at one pixel per cell of text, then each cell
 * gets the character as bright as that bit of the shape. A light passes over it slowly, so the characters change. The
 * shape's characters are drawn bright and the grain around them faint, so the dots behind don't eat the word.
 */
export function asciiWord(canvas: HTMLCanvasElement, scene: () => WordScene): Painter & { reshape(): void } {
  const ctx = canvas.getContext("2d")!, src = document.createElement("canvas"), sctx = src.getContext("2d", { willReadFrequently: true })!;
  let cols = 0, rows = 0, dpr = 1, shape: Uint8ClampedArray | null = null;
  const reshape = () => {
    if (!cols || !rows) return;
    const s = scene();
    sctx.fillStyle = "#000";
    sctx.fillRect(0, 0, cols, rows);
    sctx.fillStyle = "#fff";
    sctx.textBaseline = "alphabetic";
    // A cell is taller than wide, so the word is squashed to match and reads with its own proportions.
    const squash = CW / CH, bandTop = s.band.top / CH, band = s.band.height / CH;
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
      const cx = s.mark.x / CW, cy = s.mark.y / CH, R = s.mark.r / CH;
      sctx.strokeStyle = "#fff";
      sctx.lineWidth = 1.2;
      sctx.beginPath();
      sctx.ellipse(cx, cy, (R * CH) / CW, R, 0, 0, Math.PI * 2);
      sctx.stroke();
      sctx.beginPath();
      sctx.moveTo(cx - R * 2.3, cy); sctx.lineTo(cx - R * 0.5, cy); sctx.moveTo(cx + R * 0.5, cy); sctx.lineTo(cx + R * 2.3, cy);
      sctx.moveTo(cx, cy - R * 1.3); sctx.lineTo(cx, cy - R * 0.3); sctx.moveTo(cx, cy + R * 0.3); sctx.lineTo(cx, cy + R * 1.3);
      sctx.stroke();
    }
    shape = sctx.getImageData(0, 0, cols, rows).data;
  };
  return {
    resize() {
      dpr = Math.min(2, devicePixelRatio || 1);
      canvas.width = Math.round(canvas.clientWidth * dpr);
      canvas.height = Math.round(canvas.clientHeight * dpr);
      cols = Math.floor(canvas.clientWidth / CW);
      rows = Math.floor(canvas.clientHeight / CH);
      src.width = Math.max(1, cols);
      src.height = Math.max(1, rows);
      reshape();
    },
    reshape,
    paint(time) {
      if (!shape) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.font = `400 ${FONT_PX}px "Geist Mono", monospace`;
      ctx.textBaseline = "top";
      const sweep = ((time / 5200) % 1.6) - 0.3, beat = Math.floor(time / 700);
      for (let y = 0; y < rows; y++) {
        let bright = "", faint = "";
        for (let x = 0; x < cols; x++) {
          const s = shape[(y * cols + x) * 4] / 255;
          const light = Math.exp(-Math.pow(x / cols + (y / rows) * 0.35 - sweep, 2) / 0.02);
          const grain = hash(x, y + beat) * 0.12;
          const v = Math.min(0.999, s * (0.78 + 0.22 * light) + grain * (s > 0.05 ? 1 : 0.35));
          const ch = RAMP[Math.floor(v * RAMP.length)];
          if (s > 0.25) { bright += ch; faint += " "; } else { bright += " "; faint += ch; }
        }
        ctx.fillStyle = "rgba(236,235,230,.66)";
        ctx.fillText(bright, 0, y * CH);
        ctx.fillStyle = "rgba(236,235,230,.16)";
        ctx.fillText(faint, 0, y * CH);
      }
    },
  };
}

/**
 * Text going round: as many rings of `phrase` as fit a line apart, each turning at its own pace and broken in places, brighter
 * towards the edge.
 */
export function textRings(canvas: HTMLCanvasElement, phrase: string): Painter {
  const ctx = canvas.getContext("2d")!;
  let s = 0, dpr = 1;
  return {
    resize() {
      dpr = Math.min(2, devicePixelRatio || 1);
      s = canvas.clientWidth;
      canvas.width = Math.round(s * dpr);
      canvas.height = Math.round(s * dpr);
    },
    paint(time) {
      if (!s) return;
      ctx.setTransform(dpr, 0, 0, dpr, (s / 2) * dpr, (s / 2) * dpr);
      ctx.clearRect(-s / 2, -s / 2, s, s);
      ctx.font = '500 10px "Geist Mono", monospace';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const inner = 16, outer = s / 2 - 6, count = Math.max(2, Math.min(6, Math.floor((outer - inner) / 12) + 1));
      for (let k = 0; k < count; k++) {
        const r = inner + (k * (outer - inner)) / (count - 1), n = Math.floor((2 * Math.PI * r) / 8.2);
        const turn = (time / (22000 + k * 7000)) * (k % 2 ? -1 : 1) * Math.PI * 2;
        ctx.fillStyle = `rgba(236,235,230,${0.12 + 0.07 * k})`;
        for (let i = 0; i < n; i++) {
          const a = turn + (i / n) * Math.PI * 2;
          if (Math.sin(a * 2 + k + time / 9000) < -0.55 + k * 0.05) continue; // worn in places
          ctx.save();
          ctx.rotate(a);
          ctx.translate(0, -r);
          ctx.fillText(phrase[(i + k * 7) % phrase.length], 0, 0);
          ctx.restore();
        }
      }
    },
  };
}
