import { CanvasTexture, LinearMipmapLinearFilter, SRGBColorSpace, type Texture } from 'three';
import { RANKS, SUITS, isRed, makeCard, type Card, type Rank, type Suit } from '../core/cards';
import { makeRng } from '../scene/textures/canvasUtils';

/**
 * Prozeduraler Kartenatlas: alle 52 Blätter, die Rückseite und eine
 * einfarbige Kantenzelle in einer Textur.
 *
 * Ein gemeinsamer Atlas ist der entscheidende Trick für das Performance-Budget:
 * Alle Karten teilen sich dadurch ein einziges Material und eine einzige
 * Textur. Nur die UV-Koordinaten unterscheiden sich, und die stecken in der
 * Geometrie der jeweiligen Karte.
 *
 * Aufteilung: 8 Spalten x 7 Zeilen = 56 Zellen.
 */

export const ATLAS_COLS = 8;
export const ATLAS_ROWS = 7;
/** Zellenformat 176:248 entspricht fast genau dem Kartenmaß 63:88 mm. */
const CELL_W = 176;
const CELL_H = 248;
/** Zellenindex der Rückseite. */
export const BACK_INDEX = 52;
/** Zellenindex einer einfarbigen Fläche für die Kartenkanten. */
export const EDGE_INDEX = 53;

const SUIT_GLYPH: Readonly<Record<Suit, string>> = {
  clubs: '\u2663',
  diamonds: '\u2666',
  hearts: '\u2665',
  spades: '\u2660',
};

const RED = '#b8162c';
const BLACK = '#15151a';
const PAPER = '#fcf9f1';
const PAPER_SHADE = '#ece4d3';
const GOLD = '#c9a24d';

const SERIF = 'Georgia, "Times New Roman", serif';

/** Pip-Anordnung je Zahlkarte, als Anteile des Mittelfeldes (x, y). */
const PIP_LAYOUT: Readonly<Record<string, readonly (readonly [number, number])[]>> = {
  '2': [[0.5, 0.0], [0.5, 1.0]],
  '3': [[0.5, 0.0], [0.5, 0.5], [0.5, 1.0]],
  '4': [[0.0, 0.0], [1.0, 0.0], [0.0, 1.0], [1.0, 1.0]],
  '5': [[0.0, 0.0], [1.0, 0.0], [0.5, 0.5], [0.0, 1.0], [1.0, 1.0]],
  '6': [[0.0, 0.0], [1.0, 0.0], [0.0, 0.5], [1.0, 0.5], [0.0, 1.0], [1.0, 1.0]],
  '7': [[0.0, 0.0], [1.0, 0.0], [0.5, 0.25], [0.0, 0.5], [1.0, 0.5], [0.0, 1.0], [1.0, 1.0]],
  '8': [
    [0.0, 0.0], [1.0, 0.0], [0.5, 0.25], [0.0, 0.5],
    [1.0, 0.5], [0.5, 0.75], [0.0, 1.0], [1.0, 1.0],
  ],
  '9': [
    [0.0, 0.0], [1.0, 0.0], [0.0, 0.333], [1.0, 0.333], [0.5, 0.5],
    [0.0, 0.667], [1.0, 0.667], [0.0, 1.0], [1.0, 1.0],
  ],
  '10': [
    [0.0, 0.0], [1.0, 0.0], [0.5, 0.167], [0.0, 0.333], [1.0, 0.333],
    [0.0, 0.667], [1.0, 0.667], [0.5, 0.833], [0.0, 1.0], [1.0, 1.0],
  ],
};

/**
 * Zeichnet den Atlas und liefert ihn als Textur.
 * `scale` kommt aus der Qualitätsstufe (0.5 = halbe Kantenlänge).
 */
export function buildCardAtlas(scale: number, maxAnisotropy: number): Texture {
  const cw = Math.max(88, Math.round(CELL_W * scale));
  const ch = Math.max(124, Math.round(CELL_H * scale));
  const canvas = document.createElement('canvas');
  canvas.width = cw * ATLAS_COLS;
  canvas.height = ch * ATLAS_ROWS;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D-Kontext für den Kartenatlas nicht verfügbar');

  // Ungenutzte Zellen in Papierfarbe lassen: Greift die Filterung doch einmal
  // über eine Zellgrenze, fällt es nicht als dunkler Saum auf.
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  for (let id = 0; id < 52; id++) {
    const card = makeCard(id);
    const col = id % ATLAS_COLS;
    const row = Math.floor(id / ATLAS_COLS);
    drawFace(ctx, card, col * cw, row * ch, cw, ch);
  }

  drawBack(ctx, (BACK_INDEX % ATLAS_COLS) * cw, Math.floor(BACK_INDEX / ATLAS_COLS) * ch, cw, ch);

  // Einfarbige Zelle für die Schnittkanten der Karte.
  ctx.fillStyle = PAPER_SHADE;
  ctx.fillRect(
    (EDGE_INDEX % ATLAS_COLS) * cw,
    Math.floor(EDGE_INDEX / ATLAS_COLS) * ch,
    cw,
    ch,
  );

  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

/** UV-Rechteck einer Atlas-Zelle. v wird von unten gezählt (OpenGL-Konvention). */
export function cellUV(index: number): { u0: number; v0: number; u1: number; v1: number } {
  const col = index % ATLAS_COLS;
  const row = Math.floor(index / ATLAS_COLS);
  return {
    u0: col / ATLAS_COLS,
    u1: (col + 1) / ATLAS_COLS,
    // Zeile 0 liegt im Canvas oben, in UV aber unten.
    v0: 1 - (row + 1) / ATLAS_ROWS,
    v1: 1 - row / ATLAS_ROWS,
  };
}

// --- Zeichenroutinen ---------------------------------------------------------

function drawFace(
  ctx: CanvasRenderingContext2D,
  card: Card,
  ox: number,
  oy: number,
  w: number,
  h: number,
): void {
  const color = isRed(card) ? RED : BLACK;
  const glyph = SUIT_GLYPH[card.suit];

  ctx.save();
  ctx.translate(ox, oy);
  // Das Blatt füllt die Zelle vollständig; die abgerundete Silhouette macht
  // die Geometrie, nicht die Textur.
  ctx.beginPath();
  ctx.rect(0, 0, w, h);
  ctx.clip();

  // Papier mit sehr leichtem Verlauf, damit die Fläche nicht tot wirkt.
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, '#fffdf8');
  g.addColorStop(1, '#f3ecdd');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  paperGrain(ctx, w, h, card.id);

  // Feine Innenlinie als Rahmen.
  ctx.strokeStyle = 'rgba(0,0,0,0.12)';
  ctx.lineWidth = Math.max(1, w * 0.008);
  ctx.strokeRect(w * 0.045, h * 0.032, w * 0.91, h * 0.936);

  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  // Eckindex oben links, gespiegelt unten rechts – wie auf echten Karten,
  // damit die Karte auch im Fächer ablesbar bleibt.
  const ix = w * 0.145;
  const iy = h * 0.085;
  drawIndex(ctx, card.rank, glyph, ix, iy, w);
  ctx.save();
  ctx.translate(w, h);
  ctx.rotate(Math.PI);
  drawIndex(ctx, card.rank, glyph, ix, iy, w);
  ctx.restore();

  if (card.rank === 'A') {
    drawAce(ctx, glyph, color, w, h);
  } else if (card.rank === 'J' || card.rank === 'Q' || card.rank === 'K') {
    drawCourt(ctx, card.rank, glyph, color, w, h);
  } else {
    drawPips(ctx, card.rank, glyph, w, h);
  }

  ctx.restore();
}

/** Kaum sichtbare Körnung – nimmt der Fläche den Plastikeindruck. */
function paperGrain(ctx: CanvasRenderingContext2D, w: number, h: number, seed: number): void {
  const rnd = makeRng(seed * 977 + 13);
  ctx.save();
  ctx.globalAlpha = 0.035;
  ctx.fillStyle = '#6b5a3e';
  const dots = Math.round(w * h * 0.012);
  for (let i = 0; i < dots; i++) {
    ctx.fillRect(rnd() * w, rnd() * h, 1, 1);
  }
  ctx.restore();
}

function drawIndex(
  ctx: CanvasRenderingContext2D,
  rank: Rank,
  glyph: string,
  x: number,
  y: number,
  w: number,
): void {
  // "10" braucht mehr Platz als eine einzelne Ziffer.
  const size = rank === '10' ? w * 0.2 : w * 0.25;
  ctx.font = `bold ${size}px ${SERIF}`;
  ctx.fillText(rank, x, y);
  ctx.font = `${w * 0.17}px ${SERIF}`;
  ctx.fillText(glyph, x, y + w * 0.21);
}

/** Mittelfeld der Zahlkarten. */
function drawPips(
  ctx: CanvasRenderingContext2D,
  rank: Rank,
  glyph: string,
  w: number,
  h: number,
): void {
  const layout = PIP_LAYOUT[rank];
  if (!layout) return;
  // Mittelfeld zwischen den Eckindizes.
  const x0 = w * 0.3;
  const x1 = w * 0.7;
  const y0 = h * 0.155;
  const y1 = h * 0.845;

  ctx.font = `${w * 0.19}px ${SERIF}`;
  for (const [px, py] of layout) {
    const x = x0 + px * (x1 - x0);
    const y = y0 + py * (y1 - y0);
    ctx.save();
    ctx.translate(x, y);
    // Untere Hälfte steht wie auf echten Karten auf dem Kopf.
    if (py > 0.55) ctx.rotate(Math.PI);
    ctx.fillText(glyph, 0, 0);
    ctx.restore();
  }
}

/** Ass: ein großes Zeichen in einem Zierkranz. */
function drawAce(
  ctx: CanvasRenderingContext2D,
  glyph: string,
  color: string,
  w: number,
  h: number,
): void {
  const cx = w / 2;
  const cy = h / 2;
  const r = w * 0.3;

  ctx.save();
  ctx.strokeStyle = GOLD;
  ctx.lineWidth = Math.max(1, w * 0.01);
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.globalAlpha = 0.5;
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.9, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  ctx.fillStyle = color;
  ctx.font = `${w * 0.44}px ${SERIF}`;
  ctx.fillText(glyph, cx, cy);
}

/**
 * Bildkarten: ein Wappenfeld mit stilisiertem Zeichen statt einer
 * Figurenzeichnung. Das bleibt auch bei kleiner Textur lesbar und kostet
 * keine zusätzlichen Pixel.
 */
function drawCourt(
  ctx: CanvasRenderingContext2D,
  rank: Rank,
  glyph: string,
  color: string,
  w: number,
  h: number,
): void {
  const bx = w * 0.22;
  const by = h * 0.17;
  const bw = w * 0.56;
  const bh = h * 0.66;
  const cx = w / 2;

  // Wappenfeld.
  roundRect(ctx, bx, by, bw, bh, w * 0.05);
  ctx.fillStyle = color === RED ? 'rgba(184,22,44,0.07)' : 'rgba(21,21,26,0.06)';
  ctx.fill();
  ctx.strokeStyle = GOLD;
  ctx.lineWidth = Math.max(1, w * 0.011);
  ctx.stroke();

  ctx.fillStyle = color;
  ctx.strokeStyle = color;

  // Symbol oben: Krone, Reif oder Klinge.
  const symY = by + bh * 0.26;
  const symS = w * 0.17;
  if (rank === 'K') drawCrown(ctx, cx, symY, symS);
  else if (rank === 'Q') drawTiara(ctx, cx, symY, symS);
  else drawBlade(ctx, cx, symY, symS);

  // Buchstabe in der Mitte.
  ctx.font = `bold ${w * 0.3}px ${SERIF}`;
  ctx.fillText(rank, cx, by + bh * 0.58);

  // Farbe unten.
  ctx.font = `${w * 0.17}px ${SERIF}`;
  ctx.fillText(glyph, cx, by + bh * 0.84);
}

function drawCrown(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number): void {
  const hw = s * 0.62;
  ctx.beginPath();
  ctx.moveTo(cx - hw, cy + s * 0.34);
  ctx.lineTo(cx - hw, cy - s * 0.18);
  ctx.lineTo(cx - hw * 0.5, cy + s * 0.1);
  ctx.lineTo(cx, cy - s * 0.4);
  ctx.lineTo(cx + hw * 0.5, cy + s * 0.1);
  ctx.lineTo(cx + hw, cy - s * 0.18);
  ctx.lineTo(cx + hw, cy + s * 0.34);
  ctx.closePath();
  ctx.fill();
}

function drawTiara(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number): void {
  ctx.lineWidth = Math.max(1, s * 0.13);
  ctx.beginPath();
  ctx.arc(cx, cy + s * 0.12, s * 0.5, Math.PI * 1.08, Math.PI * 1.92);
  ctx.stroke();
  for (const dx of [-0.42, 0, 0.42]) {
    ctx.beginPath();
    ctx.arc(cx + dx * s, cy - s * 0.26, s * 0.12, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawBlade(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number): void {
  ctx.beginPath();
  ctx.moveTo(cx, cy - s * 0.46);
  ctx.lineTo(cx + s * 0.16, cy + s * 0.12);
  ctx.lineTo(cx, cy + s * 0.3);
  ctx.lineTo(cx - s * 0.16, cy + s * 0.12);
  ctx.closePath();
  ctx.fill();
  ctx.lineWidth = Math.max(1, s * 0.11);
  ctx.beginPath();
  ctx.moveTo(cx - s * 0.38, cy + s * 0.2);
  ctx.lineTo(cx + s * 0.38, cy + s * 0.2);
  ctx.stroke();
}

function drawBack(
  ctx: CanvasRenderingContext2D,
  ox: number,
  oy: number,
  w: number,
  h: number,
): void {
  ctx.save();
  ctx.translate(ox, oy);
  ctx.beginPath();
  ctx.rect(0, 0, w, h);
  ctx.clip();

  ctx.fillStyle = '#7d101c';
  ctx.fillRect(0, 0, w, h);

  // Goldener Doppelrahmen.
  const m = w * 0.075;
  ctx.strokeStyle = GOLD;
  ctx.lineWidth = Math.max(1, w * 0.016);
  roundRect(ctx, m, m * 0.72, w - m * 2, h - m * 1.44, w * 0.04);
  ctx.stroke();
  ctx.globalAlpha = 0.45;
  ctx.lineWidth = Math.max(1, w * 0.007);
  roundRect(ctx, m * 1.7, m * 1.22, w - m * 3.4, h - m * 2.44, w * 0.03);
  ctx.stroke();
  ctx.globalAlpha = 1;

  // Rautenmuster, auf das Innenfeld beschnitten.
  ctx.save();
  ctx.clip();
  ctx.strokeStyle = 'rgba(217,182,95,0.3)';
  ctx.lineWidth = Math.max(1, w * 0.006);
  const step = w * 0.11;
  ctx.beginPath();
  for (let i = -h; i < w + h; i += step) {
    ctx.moveTo(i, 0);
    ctx.lineTo(i + h, h);
    ctx.moveTo(i, h);
    ctx.lineTo(i + h, 0);
  }
  ctx.stroke();
  ctx.restore();

  // Mittelmedaillon.
  const cx = w / 2;
  const cy = h / 2;
  ctx.beginPath();
  ctx.arc(cx, cy, w * 0.21, 0, Math.PI * 2);
  ctx.fillStyle = '#6d0d17';
  ctx.fill();
  ctx.strokeStyle = GOLD;
  ctx.lineWidth = Math.max(1, w * 0.014);
  ctx.stroke();
  ctx.globalAlpha = 0.5;
  ctx.beginPath();
  ctx.arc(cx, cy, w * 0.175, 0, Math.PI * 2);
  ctx.stroke();
  ctx.globalAlpha = 1;

  ctx.fillStyle = GOLD;
  ctx.font = `bold ${w * 0.15}px ${SERIF}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('RB', cx, cy + w * 0.005);

  ctx.restore();
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

/** Nur für Tests: Reihenfolge der Ränge im Atlas prüfbar machen. */
export const ATLAS_ORDER = { SUITS, RANKS };
