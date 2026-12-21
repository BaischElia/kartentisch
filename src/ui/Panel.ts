import {
  CanvasTexture,
  LinearFilter,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  SRGBColorSpace,
  type Texture,
} from 'three';

/**
 * Ein schwebendes Bedienfeld: Canvas-Textur auf einem Quad.
 *
 * Die Knöpfe sind keine eigenen Objekte, sondern Rechtecke auf der Zeichenfläche.
 * Das hält das Panel bei einem einzigen Draw Call, egal wie viele Knöpfe es
 * zeigt. Getroffen wird über die UV-Koordinate des Controller-Strahls.
 *
 * Neu gezeichnet wird nur, wenn sich etwas geändert hat (`markDirty`). Ein
 * Canvas pro Frame hochzuladen würde das Bildratenbudget sprengen.
 */

export interface PanelButton {
  readonly id: string;
  label: string;
  /** Zweite Zeile, z. B. der Einsatz bei "Verdoppeln". */
  sub?: string;
  /** Rechteck in Zeichenflächen-Pixeln. */
  x: number;
  y: number;
  w: number;
  h: number;
  enabled: boolean;
  /** Hervorgehobener Hauptknopf (z. B. "Geben"). */
  primary?: boolean;
  /** Farbton des Knopfes. */
  tone?: 'neutral' | 'gold' | 'green' | 'red';
}

/** Voreinstellung der Zeichenfläche des Tischpanels. */
export const PANEL_PX_W = 1024;
export const PANEL_PX_H = 576;

export class Panel {
  readonly mesh: Mesh;
  readonly canvas: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;
  /** Logische Größe der Zeichenfläche, unabhängig von der Qualitätsstufe. */
  readonly pxW: number;
  readonly pxH: number;
  private readonly texture: CanvasTexture;
  private readonly material: MeshBasicMaterial;
  private readonly geometry: PlaneGeometry;

  private buttons: PanelButton[] = [];
  private hovered: string | null = null;
  private dirty = true;
  private opacity = 1;

  constructor(widthMeters: number, scale = 1, pxW = PANEL_PX_W, pxH = PANEL_PX_H) {
    this.pxW = pxW;
    this.pxH = pxH;
    this.canvas = document.createElement('canvas');
    this.canvas.width = Math.round(pxW * scale);
    this.canvas.height = Math.round(pxH * scale);
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('2D-Kontext für das Panel nicht verfügbar');
    this.ctx = ctx;
    // Immer in logischen Koordinaten zeichnen, unabhängig von der Qualitätsstufe.
    ctx.scale(scale, scale);

    this.texture = new CanvasTexture(this.canvas);
    this.texture.colorSpace = SRGBColorSpace;
    this.texture.minFilter = LinearFilter;
    this.texture.magFilter = LinearFilter;
    this.texture.generateMipmaps = false;

    this.material = new MeshBasicMaterial({
      map: this.texture,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      fog: false,
    });

    const h = (widthMeters * pxH) / pxW;
    this.geometry = new PlaneGeometry(widthMeters, h);
    this.mesh = new Mesh(this.geometry, this.material);
    this.mesh.name = 'Panel';
    this.mesh.renderOrder = 100;
  }

  get map(): Texture {
    return this.texture;
  }

  /** Gesamtdeckkraft der Tafel, zum Ein- und Ausblenden. */
  setOpacity(value: number): void {
    const v = Math.min(1, Math.max(0, value));
    if (Math.abs(v - this.opacity) < 0.004) return;
    this.opacity = v;
    this.material.opacity = v;
  }

  setButtons(buttons: PanelButton[]): void {
    this.buttons = buttons;
    if (this.hovered && !buttons.some((b) => b.id === this.hovered)) this.hovered = null;
    this.dirty = true;
  }

  get activeButtons(): readonly PanelButton[] {
    return this.buttons;
  }

  markDirty(): void {
    this.dirty = true;
  }

  get hoveredId(): string | null {
    return this.hovered;
  }

  /**
   * Knopf unter einer UV-Koordinate finden. `null`, wenn dort keiner liegt.
   * v wird von unten gezählt, die Zeichenfläche von oben – daher gespiegelt.
   */
  hitTest(u: number, v: number): PanelButton | null {
    const px = u * this.pxW;
    const py = (1 - v) * this.pxH;
    for (const b of this.buttons) {
      if (px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h) return b;
    }
    return null;
  }

  /** Hervorhebung setzen; meldet, ob sich etwas geändert hat. */
  setHovered(id: string | null): boolean {
    if (this.hovered === id) return false;
    this.hovered = id;
    this.dirty = true;
    return true;
  }

  /**
   * Zeichnet neu, falls nötig. `drawContent` füllt alles oberhalb der Knöpfe;
   * die Knöpfe selbst zeichnet das Panel einheitlich.
   */
  render(drawContent: (ctx: CanvasRenderingContext2D) => void): void {
    if (!this.dirty) return;
    this.dirty = false;
    const ctx = this.ctx;

    ctx.clearRect(0, 0, this.pxW, this.pxH);

    // Hintergrundtafel.
    roundRect(ctx, 6, 6, this.pxW - 12, this.pxH - 12, 28);
    ctx.fillStyle = 'rgba(14,12,10,0.88)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(217,182,95,0.55)';
    ctx.lineWidth = 3;
    ctx.stroke();

    drawContent(ctx);
    for (const b of this.buttons) this.drawButton(ctx, b);

    this.texture.needsUpdate = true;
  }

  private drawButton(ctx: CanvasRenderingContext2D, b: PanelButton): void {
    const hot = this.hovered === b.id && b.enabled;
    const r = 16;

    let fill = 'rgba(42,38,33,0.95)';
    let border = 'rgba(217,182,95,0.45)';
    let text = '#f0e6d2';

    if (!b.enabled) {
      fill = 'rgba(28,26,24,0.6)';
      border = 'rgba(120,110,95,0.25)';
      text = 'rgba(240,230,210,0.3)';
    } else if (b.tone === 'green') {
      fill = hot ? '#2d9e5c' : '#1f7a44';
      border = '#49d487';
      text = '#ffffff';
    } else if (b.tone === 'red') {
      fill = hot ? '#d9344a' : '#a3162a';
      border = '#ff7b8c';
      text = '#ffffff';
    } else if (b.tone === 'gold' || b.primary) {
      fill = hot ? '#e8c877' : '#c9a24d';
      border = '#ffe9a8';
      text = '#1a1510';
    } else if (hot) {
      fill = 'rgba(78,70,58,0.98)';
      border = 'rgba(255,233,168,0.9)';
    }

    roundRect(ctx, b.x, b.y, b.w, b.h, r);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.lineWidth = hot ? 4 : 2;
    ctx.strokeStyle = border;
    ctx.stroke();

    ctx.fillStyle = text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const cx = b.x + b.w / 2;
    if (b.sub) {
      ctx.font = 'bold 38px Georgia, serif';
      ctx.fillText(b.label, cx, b.y + b.h / 2 - 16);
      ctx.font = '24px Georgia, serif';
      ctx.fillText(b.sub, cx, b.y + b.h / 2 + 22);
    } else {
      ctx.font = 'bold 40px Georgia, serif';
      ctx.fillText(b.label, cx, b.y + b.h / 2);
    }
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
    this.texture.dispose();
    this.mesh.removeFromParent();
  }
}

export function roundRect(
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
