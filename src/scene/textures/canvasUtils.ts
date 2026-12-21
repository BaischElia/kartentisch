/**
 * Kleine Helfer für prozedurale Canvas-Texturen.
 * Bewusst ohne Three.js-Import, damit die Funktionen in Tests nutzbar bleiben.
 */

/** Deterministischer RNG (mulberry32) – gleiche Textur bei jedem Start. */
export function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

export function ctx2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d', { alpha: true });
  if (!ctx) throw new Error('2D-Context konnte nicht erzeugt werden');
  return ctx;
}

/**
 * Legt feines Rauschen über die gesamte Fläche. Simuliert Filz-/Holzkorn,
 * ohne dass echte Noise-Shader im Frame Kosten verursachen.
 */
export function addNoise(
  ctx: CanvasRenderingContext2D,
  amount: number,
  seed: number,
  monochrome = true,
): void {
  const { width, height } = ctx.canvas;
  const image = ctx.getImageData(0, 0, width, height);
  const data = image.data;
  const rng = makeRng(seed);
  for (let i = 0; i < data.length; i += 4) {
    const n = (rng() - 0.5) * amount;
    const nr = monochrome ? n : (rng() - 0.5) * amount;
    const ng = monochrome ? n : (rng() - 0.5) * amount;
    const nb = monochrome ? n : (rng() - 0.5) * amount;
    data[i] = clamp255((data[i] ?? 0) + (monochrome ? n : nr));
    data[i + 1] = clamp255((data[i + 1] ?? 0) + (monochrome ? n : ng));
    data[i + 2] = clamp255((data[i + 2] ?? 0) + (monochrome ? n : nb));
  }
  ctx.putImageData(image, 0, 0);
}

function clamp255(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

/** Radiale Abdunklung zum Rand hin – ersetzt Echtzeit-Schatten/AO. */
export function addVignette(
  ctx: CanvasRenderingContext2D,
  strength: number,
  innerStop = 0.45,
): void {
  const { width: w, height: h } = ctx.canvas;
  const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * innerStop, w / 2, h / 2, Math.max(w, h) * 0.72);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(1, `rgba(0,0,0,${strength})`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
}

/**
 * Zeichnet Text entlang eines Kreisbogens.
 * @param radius Radius des Bogens in Pixeln
 * @param centerAngle Mittelwinkel in Radiant (0 = rechts, wächst im Uhrzeigersinn)
 * @param flip true = Text steht auf dem Kopf (für untere Bogenhälften)
 */
export function drawArcText(
  ctx: CanvasRenderingContext2D,
  text: string,
  cx: number,
  cy: number,
  radius: number,
  centerAngle: number,
  letterSpacing = 1.0,
  flip = false,
): void {
  const widths: number[] = [];
  let total = 0;
  for (const char of text) {
    const w = ctx.measureText(char).width * letterSpacing;
    widths.push(w);
    total += w;
  }
  const totalAngle = total / radius;
  let angle = centerAngle - totalAngle / 2;
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  text.split('').forEach((char, i) => {
    const w = widths[i] ?? 0;
    const a = angle + w / radius / 2;
    ctx.save();
    ctx.translate(cx + Math.cos(a) * radius, cy + Math.sin(a) * radius);
    ctx.rotate(a + (flip ? -Math.PI / 2 : Math.PI / 2));
    ctx.fillText(char, 0, 0);
    ctx.restore();
    angle += w / radius;
  });
  ctx.restore();
}
