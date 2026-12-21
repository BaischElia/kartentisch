import {
  CanvasTexture,
  LinearMipmapLinearFilter,
  LinearFilter,
  RepeatWrapping,
  SRGBColorSpace,
  Texture,
} from 'three';
import { addNoise, addVignette, createCanvas, ctx2d, drawArcText, makeRng } from './canvasUtils';
import {
  FELT_UV_MIN_X,
  FELT_UV_MIN_Z,
  FELT_UV_SPAN_X,
  FELT_UV_SPAN_Z,
  SEATS,
} from '../layout';

export type FeltColor = 'green' | 'crimson';

/**
 * Erzeugt alle prozeduralen Texturen einmalig beim Start und cached sie.
 * Es werden ausschließlich Zweierpotenz-Größen verwendet, damit Mipmapping
 * und Kompression auf der Quest sauber greifen.
 */
export class TextureFactory {
  private readonly cache = new Map<string, Texture>();

  constructor(
    private readonly maxAnisotropy: number,
    /** Skalierung der Texturgrößen nach Qualitätsstufe (1 = voll, 0.5 = halb). */
    private readonly scale: number,
  ) {}

  dispose(): void {
    for (const tex of this.cache.values()) tex.dispose();
    this.cache.clear();
  }

  private size(base: number): number {
    const s = Math.max(128, Math.round(base * this.scale));
    // Auf die nächste Zweierpotenz abrunden.
    return 2 ** Math.floor(Math.log2(s));
  }

  private finish(key: string, canvas: HTMLCanvasElement, repeat?: [number, number]): Texture {
    const tex = new CanvasTexture(canvas);
    tex.colorSpace = SRGBColorSpace;
    tex.anisotropy = this.maxAnisotropy;
    tex.minFilter = LinearMipmapLinearFilter;
    tex.magFilter = LinearFilter;
    tex.generateMipmaps = true;
    if (repeat) {
      tex.wrapS = RepeatWrapping;
      tex.wrapT = RepeatWrapping;
      tex.repeat.set(repeat[0], repeat[1]);
    }
    tex.needsUpdate = true;
    this.cache.set(key, tex);
    return tex;
  }

  /** Tischfilz inklusive aufgedruckter Markierungen. Nicht kachelbar. */
  felt(color: FeltColor = 'green'): Texture {
    const key = `felt:${color}`;
    const cached = this.cache.get(key);
    if (cached) return cached;

    const px = this.size(2048);
    const canvas = createCanvas(px, px);
    const ctx = ctx2d(canvas);

    const minX = FELT_UV_MIN_X;
    const spanX = FELT_UV_SPAN_X;
    const minZ = FELT_UV_MIN_Z;
    const spanZ = FELT_UV_SPAN_Z;
    /** Welt-X -> Canvas-X */
    const tx = (x: number): number => ((x - minX) / spanX) * px;
    /** Welt-Z -> Canvas-Y (Dealerseite oben im Bild) */
    const ty = (z: number): number => ((z - minZ) / spanZ) * px;
    /** Meter -> Pixel (X-Richtung; beide Achsen nahezu gleich skaliert) */
    const m = (meters: number): number => (meters / spanX) * px;

    const base = color === 'green' ? '#13492f' : '#5c1322';
    const dark = color === 'green' ? '#0b2f1e' : '#3a0b16';
    const gold = '#d9b65f';
    const goldDim = 'rgba(217, 182, 95, 0.55)';

    ctx.fillStyle = base;
    ctx.fillRect(0, 0, px, px);

    // Weiches Licht aus der Tischmitte (gebackener Spot-Look).
    const glow = ctx.createRadialGradient(px / 2, ty(0.1), m(0.1), px / 2, ty(0.1), m(1.5));
    glow.addColorStop(0, 'rgba(255, 238, 200, 0.16)');
    glow.addColorStop(0.55, 'rgba(255, 230, 180, 0.05)');
    glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, px, px);

    // Filzstruktur: feine Fasern.
    const rng = makeRng(0x5eed1);
    ctx.globalAlpha = 0.05;
    ctx.strokeStyle = dark;
    ctx.lineWidth = Math.max(1, m(0.0012));
    for (let i = 0; i < 2600; i++) {
      const x = rng() * px;
      const y = rng() * px;
      const a = rng() * Math.PI;
      const len = m(0.004) + rng() * m(0.012);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // --- Aufdrucke ---------------------------------------------------------
    // Bogentext liegt auf einem Kreis, dessen Mittelpunkt unterhalb (Spielerseite)
    // sitzt, damit der Text aus Spielersicht aufrecht und leicht gewölbt steht.
    const arcCx = px / 2;
    const arcCy = ty(1.55);
    const fontStack = '"Trebuchet MS", "Gill Sans", sans-serif';

    ctx.fillStyle = gold;
    ctx.font = `600 ${Math.round(m(0.062))}px ${fontStack}`;
    drawArcText(ctx, 'BLACKJACK PAYS 3 TO 2', arcCx, arcCy, arcCy - ty(-0.30), -Math.PI / 2, 1.08);

    ctx.fillStyle = goldDim;
    ctx.font = `500 ${Math.round(m(0.034))}px ${fontStack}`;
    drawArcText(ctx, 'DEALER MUST STAND ON 17 AND DRAW TO 16', arcCx, arcCy, arcCy - ty(-0.16), -Math.PI / 2, 1.05);

    // Insurance-Bogen mit zwei Linien.
    const insR = arcCy - ty(0.02);
    ctx.strokeStyle = goldDim;
    ctx.lineWidth = Math.max(1, m(0.004));
    for (const r of [insR + m(0.055), insR - m(0.055)]) {
      ctx.beginPath();
      ctx.arc(arcCx, arcCy, r, -Math.PI / 2 - 0.62, -Math.PI / 2 + 0.62);
      ctx.stroke();
    }
    ctx.fillStyle = gold;
    ctx.font = `600 ${Math.round(m(0.038))}px ${fontStack}`;
    drawArcText(ctx, 'I N S U R A N C E   P A Y S   2   T O   1', arcCx, arcCy, insR, -Math.PI / 2, 1.0);

    // Einsatzfelder pro Sitz.
    for (const seat of SEATS) {
      const cx = tx(seat.betSpot[0]);
      const cy = ty(seat.betSpot[2]);
      const rOuter = m(0.105);

      ctx.strokeStyle = gold;
      ctx.lineWidth = Math.max(1, m(0.006));
      ctx.beginPath();
      ctx.arc(cx, cy, rOuter, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = goldDim;
      ctx.lineWidth = Math.max(1, m(0.0025));
      ctx.beginPath();
      ctx.arc(cx, cy, rOuter - m(0.014), 0, Math.PI * 2);
      ctx.stroke();

      // Leichte Abdunklung im Feld, damit Chips optisch "sitzen".
      const inner = ctx.createRadialGradient(cx, cy, 0, cx, cy, rOuter);
      inner.addColorStop(0, 'rgba(0,0,0,0.10)');
      inner.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = inner;
      ctx.beginPath();
      ctx.arc(cx, cy, rOuter, 0, Math.PI * 2);
      ctx.fill();

      // Sitznummer dezent unterhalb des Feldes.
      ctx.fillStyle = 'rgba(217, 182, 95, 0.35)';
      ctx.font = `600 ${Math.round(m(0.028))}px ${fontStack}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(seat.index + 1), cx, cy + rOuter + m(0.034));
    }

    addNoise(ctx, 10, 0xbeef);
    addVignette(ctx, 0.42, 0.3);

    return this.finish(key, canvas);
  }

  /** Dunkles Holzpaneel, kachelbar. Für Tischkörper, Wände und Vertäfelung. */
  wood(): Texture {
    const key = 'wood';
    const cached = this.cache.get(key);
    if (cached) return cached;

    const px = this.size(512);
    const canvas = createCanvas(px, px);
    const ctx = ctx2d(canvas);
    const rng = makeRng(0x7700d);

    ctx.fillStyle = '#54351f';
    ctx.fillRect(0, 0, px, px);

    // Maserung als horizontale, leicht wellige Linien.
    for (let i = 0; i < 180; i++) {
      const y = rng() * px;
      const shade = 0.05 + rng() * 0.16;
      ctx.strokeStyle = rng() > 0.5
        ? `rgba(126, 84, 46, ${shade})`
        : `rgba(32, 19, 10, ${shade})`;
      ctx.lineWidth = 1 + rng() * (px / 180);
      ctx.beginPath();
      ctx.moveTo(0, y);
      const amp = px * 0.012 * rng();
      for (let x = 0; x <= px; x += px / 16) {
        ctx.lineTo(x, y + Math.sin((x / px) * Math.PI * 2 + i) * amp);
      }
      ctx.stroke();
    }

    // Senkrechte Paneelfugen.
    ctx.strokeStyle = 'rgba(0,0,0,0.5)';
    ctx.lineWidth = Math.max(2, px / 170);
    for (const u of [0.0, 0.5]) {
      ctx.beginPath();
      ctx.moveTo(u * px, 0);
      ctx.lineTo(u * px, px);
      ctx.stroke();
    }

    addNoise(ctx, 12, 0x1234);
    return this.finish(key, canvas, [1, 1]);
  }

  /** Gepolsterter Lederrand, kachelbar entlang des Tischumfangs. */
  leather(): Texture {
    const key = 'leather';
    const cached = this.cache.get(key);
    if (cached) return cached;

    const px = this.size(256);
    const canvas = createCanvas(px, px);
    const ctx = ctx2d(canvas);
    const rng = makeRng(0x1ea7);

    ctx.fillStyle = '#35211a';
    ctx.fillRect(0, 0, px, px);
    // Narbung.
    for (let i = 0; i < 1400; i++) {
      const x = rng() * px;
      const y = rng() * px;
      const r = px * (0.004 + rng() * 0.012);
      ctx.fillStyle = rng() > 0.5 ? 'rgba(92, 62, 44, 0.32)' : 'rgba(16, 9, 6, 0.32)';
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    addNoise(ctx, 8, 0x55aa);
    return this.finish(key, canvas, [1, 1]);
  }

  /** Teppichboden der Lounge, kachelbar. */
  carpet(): Texture {
    const key = 'carpet';
    const cached = this.cache.get(key);
    if (cached) return cached;

    const px = this.size(512);
    const canvas = createCanvas(px, px);
    const ctx = ctx2d(canvas);
    const rng = makeRng(0xca9e7);

    ctx.fillStyle = '#3d1620';
    ctx.fillRect(0, 0, px, px);

    // Stilisiertes Damast-Rautenmuster.
    ctx.strokeStyle = 'rgba(176, 132, 72, 0.22)';
    ctx.lineWidth = Math.max(1, px / 220);
    const cells = 4;
    const step = px / cells;
    for (let i = 0; i <= cells; i++) {
      for (let j = 0; j <= cells; j++) {
        const cx = i * step;
        const cy = j * step;
        ctx.beginPath();
        ctx.moveTo(cx, cy - step * 0.38);
        ctx.lineTo(cx + step * 0.3, cy);
        ctx.lineTo(cx, cy + step * 0.38);
        ctx.lineTo(cx - step * 0.3, cy);
        ctx.closePath();
        ctx.stroke();
      }
    }

    // Florstruktur.
    ctx.globalAlpha = 0.07;
    ctx.strokeStyle = '#000';
    for (let i = 0; i < 2200; i++) {
      const x = rng() * px;
      const y = rng() * px;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + (rng() - 0.5) * 6, y + (rng() - 0.5) * 6);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    addNoise(ctx, 14, 0x99cc);
    return this.finish(key, canvas, [1, 1]);
  }

  /**
   * Wandpaneel mit gebackenem Licht: oben dunkel, in Sconce-Höhe warm
   * aufgehellt. Ersetzt zusätzliche Echtzeitlichter.
   */
  wall(): Texture {
    const key = 'wall';
    const cached = this.cache.get(key);
    if (cached) return cached;

    const px = this.size(512);
    const canvas = createCanvas(px, px);
    const ctx = ctx2d(canvas);
    const rng = makeRng(0x3a11);

    ctx.fillStyle = '#35200e';
    ctx.fillRect(0, 0, px, px);

    // Holzmaserung senkrecht (Paneele stehen hochkant).
    for (let i = 0; i < 160; i++) {
      const x = rng() * px;
      const shade = 0.04 + rng() * 0.14;
      ctx.strokeStyle = rng() > 0.5 ? `rgba(126, 84, 40, ${shade})` : `rgba(26, 15, 6, ${shade})`;
      ctx.lineWidth = 1 + rng() * (px / 150);
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x + (rng() - 0.5) * px * 0.02, px);
      ctx.stroke();
    }

    // Vertikale Gliederung + Messing-Zierleisten.
    const bays = 4;
    for (let i = 0; i <= bays; i++) {
      const x = (i / bays) * px;
      ctx.strokeStyle = 'rgba(0,0,0,0.55)';
      ctx.lineWidth = Math.max(2, px / 140);
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, px);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(190, 150, 80, 0.22)';
      ctx.lineWidth = Math.max(1, px / 380);
      ctx.beginPath();
      ctx.moveTo(x + 3, 0);
      ctx.lineTo(x + 3, px);
      ctx.stroke();
    }

    // Gebackenes Licht: warmer Schein in Sconce-Höhe (ca. 60 % Wandhöhe),
    // Decke und Sockel bleiben dunkel. v=0 unten.
    const grad = ctx.createLinearGradient(0, 0, 0, px);
    grad.addColorStop(0.0, 'rgba(0,0,0,0.88)');      // Decke
    grad.addColorStop(0.26, 'rgba(0,0,0,0.42)');
    grad.addColorStop(0.36, 'rgba(255, 196, 110, 0.16)');
    grad.addColorStop(0.52, 'rgba(0,0,0,0.35)');
    grad.addColorStop(1.0, 'rgba(0,0,0,0.86)');      // Sockel
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, px, px);

    addNoise(ctx, 10, 0x4242);
    return this.finish(key, canvas, [1, 1]);
  }

  /**
   * Weicher runder Blob mit Alpha – Kontaktschatten unter Karten und Chips.
   * Wird als gemeinsames Material für alle Fake-Schatten verwendet.
   */
  blobShadow(): Texture {
    const key = 'blobShadow';
    const cached = this.cache.get(key);
    if (cached) return cached;

    const px = this.size(128);
    const canvas = createCanvas(px, px);
    const ctx = ctx2d(canvas);
    const g = ctx.createRadialGradient(px / 2, px / 2, 0, px / 2, px / 2, px / 2);
    g.addColorStop(0, 'rgba(0,0,0,0.75)');
    g.addColorStop(0.55, 'rgba(0,0,0,0.38)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, px, px);

    const tex = new CanvasTexture(canvas);
    tex.colorSpace = SRGBColorSpace;
    tex.minFilter = LinearMipmapLinearFilter;
    tex.magFilter = LinearFilter;
    tex.needsUpdate = true;
    this.cache.set(key, tex);
    return tex;
  }
}
