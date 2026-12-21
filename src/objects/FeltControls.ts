import {
  CanvasTexture,
  LinearFilter,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  Object3D,
  SRGBColorSpace,
  Vector3,
} from 'three';
import type { Game, PlayerAction } from '../core/game';
import { CHIP_VALUES } from '../core/rules';
import { TABLE_HEIGHT, type SeatLayout } from '../scene/layout';
import { distributeZones, zoneIndexAt, type ZoneSlot } from './zoneLayout';

/**
 * Aktionsfelder direkt auf dem Filz.
 *
 * Am echten Tisch klopft man auf den Filz, um eine Karte zu verlangen, und
 * wischt flach über ihn, um zu stehen. Genau das ist hier nachgebaut: vor den
 * eigenen Karten liegen beschriftete Felder, die man mit der Hand antippt.
 * Ein Tippen ist eine Abwärtsbewegung durch die Feldoberfläche – also ein
 * Klopfen.
 *
 * Darstellung: ein einziges Quad mit Canvas-Textur, flach auf dem Filz. Es
 * wird nur neu gezeichnet, wenn sich die Felder oder die Hervorhebung ändern.
 */

export type FeltAction =
  | { kind: 'play'; action: PlayerAction }
  | { kind: 'insurance'; take: boolean }
  | { kind: 'bet'; amount: number }
  | { kind: 'clearBet' }
  | { kind: 'deal' };

/** Breite des Feldstreifens auf dem Filz. */
const STRIP_W = 0.36;
const STRIP_D = 0.095;
/** Abstand des Streifens vom Einsatzfeld, Richtung Spieler. */
const STRIP_OFFSET = 0.13;
/** Zeichenfläche; das Seitenverhältnis folgt dem Streifen. */
const PX_W = 1024;
const PX_H = Math.round((PX_W * STRIP_D) / STRIP_W);

/** Höhe, ab der eine Hand als "über dem Feld" gilt. */
const HOVER_HEIGHT = 0.16;
/** Darunter zählt die Abwärtsbewegung als Tippen. */
const TAP_HEIGHT = 0.035;
/** Danach ist dasselbe Feld wieder auslösbar. */
const TAP_COOLDOWN = 0.45;

interface Zone {
  readonly id: string;
  readonly label: string;
  /** Mittelpunkt und halbe Breite in Streifenkoordinaten (-0.5 .. 0.5). */
  readonly cx: number;
  readonly halfW: number;
  readonly enabled: boolean;
  readonly tone: 'green' | 'red' | 'gold' | 'neutral';
}

const _local = new Vector3();

export class FeltControls {
  readonly root = new Object3D();
  private readonly mesh: Mesh;
  private readonly texture: CanvasTexture;
  private readonly material: MeshBasicMaterial;
  private readonly geometry: PlaneGeometry;
  private readonly ctx: CanvasRenderingContext2D;

  private zones: Zone[] = [];
  private hovered: string | null = null;
  private dirty = true;
  private signature = '';
  /** Zuletzt gesehene Höhe je Hand, um eine Abwärtsbewegung zu erkennen. */
  private readonly lastHeight = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
  private cooldown = 0;

  constructor(
    private readonly game: Game,
    scale = 1,
  ) {
    this.root.name = 'FeltControls';

    const canvas = document.createElement('canvas');
    canvas.width = Math.round(PX_W * scale);
    canvas.height = Math.round(PX_H * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D-Kontext für die Filzfelder nicht verfügbar');
    ctx.scale(scale, scale);
    this.ctx = ctx;

    this.texture = new CanvasTexture(canvas);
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

    this.geometry = new PlaneGeometry(STRIP_W, STRIP_D);
    // Das Quad liegt flach auf dem Filz.
    this.geometry.rotateX(-Math.PI / 2);
    this.mesh = new Mesh(this.geometry, this.material);
    this.mesh.renderOrder = 50;
    this.mesh.frustumCulled = false;
    this.root.add(this.mesh);
  }

  /** Streifen vor den Sitz legen, zwischen Karten und Tischkante. */
  placeAt(seat: SeatLayout): void {
    const fx = -Math.sin(seat.yaw);
    const fz = -Math.cos(seat.yaw);
    this.root.position.set(
      seat.betSpot[0] - fx * STRIP_OFFSET,
      // Minimal über dem Filz, damit nichts z-fightet.
      TABLE_HEIGHT + 0.0012,
      seat.betSpot[2] - fz * STRIP_OFFSET,
    );
    this.root.rotation.set(0, seat.yaw, 0);
    this.root.updateMatrixWorld(true);
  }

  /** Einmal pro Frame, unabhängig davon wie viele Hände verbunden sind. */
  tick(dt: number): void {
    if (this.cooldown > 0) this.cooldown = Math.max(0, this.cooldown - dt);
  }

  /**
   * Eine Handposition prüfen. Liefert die ausgelöste Aktion oder null.
   *
   * `index` unterscheidet die beiden Hände, damit die Abwärtsbewegung je Hand
   * getrennt verfolgt wird.
   */
  probe(index: number, worldPos: Vector3): FeltAction | null {
    // In die lokale Ebene des Streifens rechnen.
    _local.copy(worldPos);
    this.root.worldToLocal(_local);

    const halfD = STRIP_D / 2;
    const inStrip =
      Math.abs(_local.x) <= STRIP_W / 2 + 0.02 &&
      Math.abs(_local.z) <= halfD + 0.03 &&
      _local.y >= -0.02 &&
      _local.y <= HOVER_HEIGHT;

    const previous = this.lastHeight[index] ?? Number.POSITIVE_INFINITY;
    this.lastHeight[index] = inStrip ? _local.y : Number.POSITIVE_INFINITY;

    if (!inStrip) {
      if (this.hovered !== null && this.allHandsAway()) this.setHovered(null);
      return null;
    }

    const zone = this.zoneAt(_local.x / STRIP_W);
    this.setHovered(zone && zone.enabled ? zone.id : null);
    if (!zone || !zone.enabled) return null;

    // Tippen: von oberhalb der Schwelle darunter gefallen.
    const tapped = previous > TAP_HEIGHT && _local.y <= TAP_HEIGHT;
    if (!tapped || this.cooldown > 0) return null;
    this.cooldown = TAP_COOLDOWN;
    return decode(zone.id);
  }

  /** Hand verlässt den Bereich (z. B. Controller getrennt). */
  release(index: number): void {
    this.lastHeight[index] = Number.POSITIVE_INFINITY;
    if (this.allHandsAway()) this.setHovered(null);
  }

  /** Liegt gerade ein Feld unter einer Hand? Für Vibration und Strahlfarbe. */
  get hoveredId(): string | null {
    return this.hovered;
  }

  update(): void {
    const zones = this.buildZones();
    const sig = zones.map((z) => `${z.id}${z.enabled ? 1 : 0}`).join(',');
    if (sig !== this.signature) {
      this.signature = sig;
      this.zones = zones;
      if (this.hovered && !zones.some((z) => z.id === this.hovered)) this.hovered = null;
      this.dirty = true;
    }
    this.mesh.visible = this.zones.length > 0;
    if (this.dirty) this.draw();
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
    this.texture.dispose();
    this.mesh.removeFromParent();
  }

  // --- Intern -------------------------------------------------------------

  private allHandsAway(): boolean {
    return this.lastHeight.every((h) => !Number.isFinite(h));
  }

  private setHovered(id: string | null): void {
    if (this.hovered === id) return;
    this.hovered = id;
    this.dirty = true;
  }

  /** `nx` ist -0.5 .. 0.5 über die Streifenbreite. */
  private zoneAt(nx: number): Zone | null {
    const i = zoneIndexAt(this.zones as readonly ZoneSlot[], nx);
    return i < 0 ? null : (this.zones[i] as Zone);
  }

  private buildZones(): Zone[] {
    const g = this.game;
    const defs: Omit<Zone, 'cx' | 'halfW'>[] = [];

    switch (g.phase) {
      case 'betting':
        for (const v of CHIP_VALUES) {
          defs.push({
            id: `bet${v}`,
            label: `+${v}`,
            enabled: g.bet + v <= Math.min(g.rules.maxBet, g.bankroll),
            tone: 'neutral',
          });
        }
        defs.push({ id: 'clear', label: 'Löschen', enabled: g.bet > 0, tone: 'neutral' });
        defs.push({ id: 'deal', label: 'Geben', enabled: g.canDeal, tone: 'gold' });
        break;

      case 'insurance':
        defs.push({
          id: 'insYes',
          label: 'Versichern',
          enabled: g.bankroll >= Math.floor(g.bet / 2),
          tone: 'gold',
        });
        defs.push({ id: 'insNo', label: 'Nein', enabled: true, tone: 'neutral' });
        break;

      case 'playerTurn':
        defs.push({ id: 'hit', label: 'Karte', enabled: g.canAct('hit'), tone: 'green' });
        defs.push({ id: 'stand', label: 'Stehen', enabled: g.canAct('stand'), tone: 'red' });
        defs.push({ id: 'double', label: 'Doppeln', enabled: g.canAct('double'), tone: 'neutral' });
        defs.push({ id: 'split', label: 'Teilen', enabled: g.canAct('split'), tone: 'neutral' });
        if (g.rules.surrender) {
          defs.push({
            id: 'surrender',
            label: 'Aufgeben',
            enabled: g.canAct('surrender'),
            tone: 'neutral',
          });
        }
        break;

      default:
        return [];
    }

    // Gleichmäßig über die Streifenbreite verteilen.
    const slots = distributeZones(defs.length);
    return defs.map((d, i) => ({ ...d, ...(slots[i] as ZoneSlot) }));
  }

  private draw(): void {
    this.dirty = false;
    const ctx = this.ctx;
    ctx.clearRect(0, 0, PX_W, PX_H);
    if (this.zones.length === 0) {
      this.texture.needsUpdate = true;
      return;
    }

    for (const z of this.zones) {
      const cx = (z.cx + 0.5) * PX_W;
      const w = z.halfW * 2 * PX_W;
      const x = cx - w / 2;
      const pad = PX_H * 0.08;
      const hot = this.hovered === z.id;

      let fill = 'rgba(10,22,16,0.72)';
      let stroke = 'rgba(217,182,95,0.5)';
      let text = '#f0e6d2';
      if (!z.enabled) {
        fill = 'rgba(8,14,11,0.45)';
        stroke = 'rgba(140,130,110,0.22)';
        text = 'rgba(240,230,210,0.28)';
      } else if (z.tone === 'green') {
        fill = hot ? 'rgba(45,158,92,0.95)' : 'rgba(23,92,54,0.8)';
        stroke = '#49d487';
      } else if (z.tone === 'red') {
        fill = hot ? 'rgba(217,52,74,0.95)' : 'rgba(126,22,38,0.8)';
        stroke = '#ff7b8c';
      } else if (z.tone === 'gold') {
        fill = hot ? 'rgba(232,200,119,0.97)' : 'rgba(150,118,54,0.85)';
        stroke = '#ffe9a8';
        if (hot) text = '#1a1510';
      } else if (hot) {
        fill = 'rgba(70,64,54,0.95)';
        stroke = 'rgba(255,233,168,0.95)';
      }

      roundRect(ctx, x + 6, pad, w - 12, PX_H - pad * 2, 16);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.lineWidth = hot ? 6 : 3;
      ctx.strokeStyle = stroke;
      ctx.stroke();

      ctx.fillStyle = text;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      // Schriftgröße an die Feldbreite anpassen, damit nichts überläuft.
      const size = Math.min(PX_H * 0.42, (w / Math.max(4, z.label.length)) * 1.5);
      ctx.font = `bold ${Math.round(size)}px Georgia, serif`;
      ctx.fillText(z.label, cx, PX_H / 2);
    }

    this.texture.needsUpdate = true;
  }
}

function decode(id: string): FeltAction | null {
  if (id.startsWith('bet')) {
    const amount = Number.parseInt(id.slice(3), 10);
    return Number.isNaN(amount) ? null : { kind: 'bet', amount };
  }
  switch (id) {
    case 'clear':
      return { kind: 'clearBet' };
    case 'deal':
      return { kind: 'deal' };
    case 'hit':
    case 'stand':
    case 'double':
    case 'split':
    case 'surrender':
      return { kind: 'play', action: id };
    case 'insYes':
      return { kind: 'insurance', take: true };
    case 'insNo':
      return { kind: 'insurance', take: false };
    default:
      return null;
  }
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
