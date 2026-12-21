import { CanvasTexture, LinearMipmapLinearFilter, SRGBColorSpace, type Texture } from 'three';
import { RANKS, SUITS, isRed, makeCard, type Card, type Rank, type Suit } from '../core/cards';

/**
 * Prozeduraler Kartenatlas: alle 52 Blätter plus Rückseite in einer Textur.
 *
 * Ein gemeinsamer Atlas ist hier der entscheidende Trick für das
 * Performance-Budget: Alle Karten teilen sich dadurch ein einziges Material
 * und eine einzige Textur. Nur die UV-Koordinaten unterscheiden sich, und die
 * stecken in der Geometrie der jeweiligen Karte.
 *
 * Aufteilung: 8 Spalten x 7 Zeilen = 56 Zellen, davon 52 Blätter, 1 Rückseite.
 */

export const ATLAS_COLS = 8;
export const ATLAS_ROWS = 7;
/** Zellenformat, nahe am echten Kartenverhältnis 63:88. */
const CELL_W = 128;
const CELL_H = 182;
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

const RED = '#c2182b';
const BLACK = '#17171b';
const FACE_BG = '#fbf7ee';

/** Pip-Anordnung je Zahlkarte, als Anteile der Kartenfläche (x, y). */
const PIP_LAYOUT: Readonly<Record<string, readonly (readonly [number, number])[]>> = {
  '2': [[0.5, 0.2], [0.5, 0.8]],
  '3': [[0.5, 0.2], [0.5, 0.5], [0.5, 0.8]],
  '4': [[0.3, 0.2], [0.7, 0.2], [0.3, 0.8], [0.7, 0.8]],
  '5': [[0.3, 0.2], [0.7, 0.2], [0.5, 0.5], [0.3, 0.8], [0.7, 0.8]],
  '6': [[0.3, 0.2], [0.7, 0.2], [0.3, 0.5], [0.7, 0.5], [0.3, 0.8], [0.7, 0.8]],
  '7': [[0.3, 0.2], [0.7, 0.2], [0.5, 0.35], [0.3, 0.5], [0.7, 0.5], [0.3, 0.8], [0.7, 0.8]],
  '8': [
    [0.3, 0.2], [0.7, 0.2], [0.5, 0.35], [0.3, 0.5],
    [0.7, 0.5], [0.5, 0.65], [0.3, 0.8], [0.7, 0.8],
  ],
  '9': [
    [0.3, 0.18], [0.7, 0.18], [0.3, 0.39], [0.7, 0.39], [0.5, 0.5],
    [0.3, 0.61], [0.7, 0.61], [0.3, 0.82], [0.7, 0.82],
  ],
  '10': [
    [0.3, 0.18], [0.7, 0.18], [0.5, 0.28], [0.3, 0.39], [0.7, 0.39],
    [0.3, 0.61], [0.7, 0.61], [0.5, 0.72], [0.3, 0.82], [0.7, 0.82],
  ],
};

/**
 * Zeichnet den Atlas und liefert ihn als Textur.
 * `scale` kommt aus der Qualitätsstufe (0.5 = halbe Kantenlänge).
 */
export function buildCardAtlas(scale: number, maxAnisotropy: number): Texture {
  const cw = Math.max(64, Math.round(CELL_W * scale));
  const ch = Math.max(90, Math.round(CELL_H * scale));
  const canvas = document.createElement('canvas');
  canvas.width = cw * ATLAS_COLS;
  canvas.height = ch * ATLAS_ROWS;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D-Kontext für den Kartenatlas nicht verfügbar');

  // Hintergrund schwarz lassen: ungenutzte Zellen fallen so nicht auf, falls
  // beim Filtern doch einmal darüber hinweg gesampelt wird.
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  for (let id = 0; id < 52; id++) {
    const card = makeCard(id);
    const col = id % ATLAS_COLS;
    const row = Math.floor(id / ATLAS_COLS);
    drawFace(ctx, card, col * cw, row * ch, cw, ch);
  }

  const bc = BACK_INDEX % ATLAS_COLS;
  const br = Math.floor(BACK_INDEX / ATLAS_COLS);
  drawBack(ctx, bc * cw, br * ch, cw, ch);

  // Einfarbige Zelle für die Schnittkanten der Karte.
  const ec = EDGE_INDEX % ATLAS_COLS;
  const er = Math.floor(EDGE_INDEX / ATLAS_COLS);
  ctx.fillStyle = '#ece5d6';
  ctx.fillRect(ec * cw, er * ch, cw, ch);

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
  const u0 = col / ATLAS_COLS;
  const u1 = (col + 1) / ATLAS_COLS;
  // Die Zeile 0 liegt im Canvas oben, in UV aber unten.
  const v1 = 1 - row / ATLAS_ROWS;
  const v0 = 1 - (row + 1) / ATLAS_ROWS;
  return { u0, v0, u1, v1 };
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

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
  const pad = w * 0.035;

  ctx.save();
  ctx.translate(ox, oy);

  // Kartenblatt mit abgerundeten Ecken.
  roundRect(ctx, pad, pad, w - pad * 2, h - pad * 2, w * 0.09);
  ctx.fillStyle = FACE_BG;
  ctx.fill();
  ctx.lineWidth = Math.max(1, w * 0.012);
  ctx.strokeStyle = 'rgba(0,0,0,0.22)';
  ctx.stroke();

  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  // Eckindex oben links, gespiegelt unten rechts – wie auf echten Karten,
  // damit die Karte auch im Fächer ablesbar bleibt.
  const indexSize = w * 0.26;
  const glyphSize = w * 0.19;
  const ix = w * 0.17;
  const iy = h * 0.11;
  drawIndex(ctx, card.rank, glyph, ix, iy, indexSize, glyphSize);
  ctx.save();
  ctx.translate(w, h);
  ctx.rotate(Math.PI);
  drawIndex(ctx, card.rank, glyph, ix, iy, indexSize, glyphSize);
  ctx.restore();

  // Mittelfeld.
  const fieldX = w * 0.3;
  const fieldY = h * 0.1;
  const fieldW = w * 0.4;
  const fieldH = h * 0.8;

  if (card.rank === 'A') {
    ctx.font = `${w * 0.56}px Georgia, "Times New Roman", serif`;
    ctx.fillText(glyph, w / 2, h / 2);
  } else if (card.rank === 'J' || card.rank === 'Q' || card.rank === 'K') {
    drawCourt(ctx, card.rank, glyph, color, w, h);
  } else {
    const layout = PIP_LAYOUT[card.rank] ?? [];
    ctx.font = `${w * 0.2}px Georgia, "Times New Roman", serif`;
    for (const [px, py] of layout) {
      const x = fieldX + px * fieldW;
      const y = fieldY + py * fieldH;
      ctx.save();
      ctx.translate(x, y);
      // Untere Hälfte steht wie auf echten Karten auf dem Kopf.
      if (py > 0.55) ctx.rotate(Math.PI);
      ctx.fillText(glyph, 0, 0);
      ctx.restore();
    }
  }

  ctx.restore();
}

function drawIndex(
  ctx: CanvasRenderingContext2D,
  rank: Rank,
  glyph: string,
  x: number,
  y: number,
  rankSize: number,
  glyphSize: number,
): void {
  ctx.font = `bold ${rank === '10' ? rankSize * 0.82 : rankSize}px Georgia, "Times New Roman", serif`;
  ctx.fillText(rank, x, y);
  ctx.font = `${glyphSize}px Georgia, "Times New Roman", serif`;
  ctx.fillText(glyph, x, y + rankSize * 0.82);
}

/** Bildkarten: stilisiertes Wappenfeld statt Figurenzeichnung – lesbar und billig. */
function drawCourt(
  ctx: CanvasRenderingContext2D,
  rank: Rank,
  glyph: string,
  color: string,
  w: number,
  h: number,
): void {
  const bx = w * 0.26;
  const by = h * 0.2;
  const bw = w * 0.48;
  const bh = h * 0.6;

  roundRect(ctx, bx, by, bw, bh, w * 0.06);
  ctx.fillStyle = color === RED ? 'rgba(194,24,43,0.09)' : 'rgba(23,23,27,0.08)';
  ctx.fill();
  ctx.lineWidth = Math.max(1, w * 0.016);
  ctx.strokeStyle = color;
  ctx.stroke();

  ctx.fillStyle = color;
  ctx.font = `bold ${w * 0.34}px Georgia, "Times New Roman", serif`;
  ctx.fillText(rank, w / 2, h * 0.42);
  ctx.font = `${w * 0.22}px Georgia, "Times New Roman", serif`;
  ctx.fillText(glyph, w / 2, h * 0.63);
}

function drawBack(
  ctx: CanvasRenderingContext2D,
  ox: number,
  oy: number,
  w: number,
  h: number,
): void {
  const pad = w * 0.035;
  ctx.save();
  ctx.translate(ox, oy);

  roundRect(ctx, pad, pad, w - pad * 2, h - pad * 2, w * 0.09);
  ctx.fillStyle = '#8c1420';
  ctx.fill();
  ctx.lineWidth = Math.max(1, w * 0.012);
  ctx.strokeStyle = 'rgba(0,0,0,0.3)';
  ctx.stroke();

  // Innenrahmen in Gold.
  const m = w * 0.1;
  roundRect(ctx, m, m, w - m * 2, h - m * 2, w * 0.06);
  ctx.strokeStyle = '#d9b65f';
  ctx.lineWidth = Math.max(1, w * 0.018);
  ctx.stroke();

  // Rautenmuster, auf das Innenfeld beschnitten.
  ctx.save();
  ctx.clip();
  ctx.strokeStyle = 'rgba(217,182,95,0.33)';
  ctx.lineWidth = Math.max(1, w * 0.008);
  const step = w * 0.14;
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
  ctx.beginPath();
  ctx.arc(w / 2, h / 2, w * 0.17, 0, Math.PI * 2);
  ctx.fillStyle = '#8c1420';
  ctx.fill();
  ctx.strokeStyle = '#d9b65f';
  ctx.lineWidth = Math.max(1, w * 0.016);
  ctx.stroke();

  ctx.fillStyle = '#d9b65f';
  ctx.font = `bold ${w * 0.17}px Georgia, "Times New Roman", serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('RB', w / 2, h / 2 + w * 0.01);

  ctx.restore();
}

/** Nur für Tests: Reihenfolge der Ränge im Atlas prüfbar machen. */
export const ATLAS_ORDER = { SUITS, RANKS };
