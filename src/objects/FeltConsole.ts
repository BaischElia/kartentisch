import {
  CanvasTexture,
  LinearFilter,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  PlaneGeometry,
  SRGBColorSpace,
  Vector3,
} from 'three';
import type { Game, PlayerAction } from '../core/game';
import { ACTION_LABEL, basicStrategy } from '../core/strategy';
import { TABLE_HEIGHT, type SeatLayout } from '../scene/layout';
import { distributeZones, zoneIndexAt, type ZoneSlot } from './zoneLayout';

/**
 * Die gesamte Bedienung am Platz, direkt auf dem Tisch.
 *
 * Eine Tafel, die vor einem in der Luft schwebt, verdeckt genau das, worauf
 * man schaut: den Tisch. Deshalb liegt hier alles auf der Tischfläche.
 *
 *   Statusleiste  flach geneigt an der Tischkante, direkt vor dem Spieler.
 *                 Guthaben, Einsatz, Handwerte, Shoe und was gerade passiert.
 *   Aktionsfelder flach auf dem Filz dahinter. Man löst sie aus, indem man
 *                 von oben hineinfährt und nach unten tippt – also klopft,
 *                 wie am echten Tisch. Zeigen mit dem Strahl geht auch.
 *
 * Beide Flächen sind Canvas-Texturen und werden nur neu gezeichnet, wenn sich
 * etwas geändert hat. Zusammen kosten sie zwei Draw Calls.
 */

export type ConsoleAction =
  | { kind: 'play'; action: PlayerAction }
  | { kind: 'insurance'; take: boolean }
  | { kind: 'buyIn'; amount: number }
  | { kind: 'clearBet' }
  | { kind: 'deal' };

// --- Maße in Metern ----------------------------------------------------------

/** Breite beider Flächen. */
const WIDTH = 0.44;
/** Tiefe der flach liegenden Aktionsfelder. */
const ZONES_DEPTH = 0.09;
/** Tiefe der geneigten Statusleiste. */
const STATUS_DEPTH = 0.075;
/** Neigung der Statusleiste gegen die Waagerechte. */
const STATUS_TILT = (38 * Math.PI) / 180;
/** Abstand der Feldmitte vom Einsatzfeld, Richtung Spieler. */
const ZONES_OFFSET = 0.125;
/** Abstand der Statusleiste vom Einsatzfeld, Richtung Spieler. */
const STATUS_OFFSET = 0.215;

// --- Zeichenflächen ----------------------------------------------------------

const ZONES_PX_W = 1024;
const ZONES_PX_H = Math.round((ZONES_PX_W * ZONES_DEPTH) / WIDTH);
const STATUS_PX_W = 1024;
const STATUS_PX_H = Math.round((STATUS_PX_W * STATUS_DEPTH) / WIDTH);

// --- Tasterkennung -----------------------------------------------------------

/** Ab dieser Höhe über dem Feld gilt die Hand als darüber. */
const HOVER_HEIGHT = 0.18;
/** Darunter zählt die Abwärtsbewegung als Tippen. */
const TAP_HEIGHT = 0.038;
/** Danach ist wieder auslösbar. */
const TAP_COOLDOWN = 0.45;

interface Zone extends ZoneSlot {
  readonly id: string;
  readonly label: string;
  /** Zweite Zeile: was der Zug konkret bedeutet. */
  readonly hint: string;
  readonly enabled: boolean;
  readonly tone: 'green' | 'red' | 'gold' | 'neutral';
  /** Von der Basic Strategy empfohlen – bekommt einen Rahmen. */
  readonly advised: boolean;
}

const _local = new Vector3();

export class FeltConsole {
  readonly root = new Object3D();
  /** Fläche der Aktionsfelder, Ziel für Strahl und Maus. */
  readonly zonesMesh: Mesh;

  private readonly statusMesh: Mesh;
  private readonly zonesTex: CanvasTexture;
  private readonly statusTex: CanvasTexture;
  private readonly zonesCtx: CanvasRenderingContext2D;
  private readonly statusCtx: CanvasRenderingContext2D;
  private readonly materials: MeshBasicMaterial[] = [];
  private readonly geometries: PlaneGeometry[] = [];

  private zones: Zone[] = [];
  private hovered: string | null = null;
  private zonesDirty = true;
  private statusDirty = true;
  private zonesSignature = '';
  private statusSignature = '';
  private message = '';
  /** Zuletzt gesehene Höhe je Hand, um eine Abwärtsbewegung zu erkennen. */
  private readonly lastHeight = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
  private cooldown = 0;
  /** Empfohlenen Zug hervorheben. */
  private showAdvice = true;

  constructor(
    private readonly game: Game,
    scale = 1,
  ) {
    this.root.name = 'FeltConsole';

    // --- Aktionsfelder: flach auf dem Filz --------------------------------
    const zonesCanvas = makeCanvas(ZONES_PX_W, ZONES_PX_H, scale);
    this.zonesCtx = ctxOf(zonesCanvas, scale);
    this.zonesTex = makeTexture(zonesCanvas);
    const zonesMat = makeMaterial(this.zonesTex);
    const zonesGeo = new PlaneGeometry(WIDTH, ZONES_DEPTH);
    this.zonesMesh = new Mesh(zonesGeo, zonesMat);
    // Flach hinlegen; die Oberkante der Zeichenfläche zeigt dann zur Tischmitte.
    this.zonesMesh.rotation.x = -Math.PI / 2;
    this.zonesMesh.renderOrder = 50;
    this.zonesMesh.frustumCulled = false;

    // --- Statusleiste: leicht aufgestellt an der Tischkante ----------------
    const statusCanvas = makeCanvas(STATUS_PX_W, STATUS_PX_H, scale);
    this.statusCtx = ctxOf(statusCanvas, scale);
    this.statusTex = makeTexture(statusCanvas);
    const statusMat = makeMaterial(this.statusTex);
    const statusGeo = new PlaneGeometry(WIDTH, STATUS_DEPTH);
    this.statusMesh = new Mesh(statusGeo, statusMat);
    // Aus der Waagerechten heraus zum Spieler kippen.
    this.statusMesh.rotation.x = -(Math.PI / 2 - STATUS_TILT);
    this.statusMesh.renderOrder = 50;
    this.statusMesh.frustumCulled = false;

    this.materials.push(zonesMat, statusMat);
    this.geometries.push(zonesGeo, statusGeo);
    this.root.add(this.zonesMesh, this.statusMesh);
  }

  setAdviceVisible(value: boolean): void {
    if (this.showAdvice === value) return;
    this.showAdvice = value;
    this.zonesSignature = '';
  }

  setMessage(text: string): void {
    if (this.message === text) return;
    this.message = text;
    this.statusDirty = true;
  }

  /** Beide Flächen vor den Sitz legen. */
  placeAt(seat: SeatLayout): void {
    const fx = -Math.sin(seat.yaw);
    const fz = -Math.cos(seat.yaw);
    this.root.position.set(seat.betSpot[0], TABLE_HEIGHT, seat.betSpot[2]);
    this.root.rotation.set(0, seat.yaw, 0);

    // Lokal zeigt -Z zur Tischmitte, +Z zum Spieler.
    this.zonesMesh.position.set(0, 0.0012, ZONES_OFFSET);
    this.statusMesh.position.set(
      0,
      // Die gekippte Leiste hebt sich um ihre halbe Tiefe mal sin(Neigung).
      0.0012 + (STATUS_DEPTH / 2) * Math.sin(STATUS_TILT),
      STATUS_OFFSET,
    );
    void fx;
    void fz;
    this.root.updateMatrixWorld(true);
  }

  // --- Eingabe ---------------------------------------------------------------

  /** Einmal pro Frame, unabhängig von der Zahl verbundener Hände. */
  tick(dt: number): void {
    if (this.cooldown > 0) this.cooldown = Math.max(0, this.cooldown - dt);
  }

  /**
   * Eine Handposition prüfen. Liefert die ausgelöste Aktion oder null.
   * `index` trennt die beiden Hände, damit die Abwärtsbewegung je Hand
   * getrennt verfolgt wird.
   */
  probe(index: number, worldPos: Vector3): ConsoleAction | null {
    _local.copy(worldPos);
    this.zonesMesh.worldToLocal(_local);
    // Nach der Flachlegung ist die Höhe über dem Feld die lokale +Z-Achse.
    const height = _local.z;
    const across = _local.x;
    const along = _local.y;

    const inField =
      Math.abs(across) <= WIDTH / 2 + 0.02 &&
      Math.abs(along) <= ZONES_DEPTH / 2 + 0.03 &&
      height >= -0.02 &&
      height <= HOVER_HEIGHT;

    const previous = this.lastHeight[index] ?? Number.POSITIVE_INFINITY;
    this.lastHeight[index] = inField ? height : Number.POSITIVE_INFINITY;

    if (!inField) {
      if (this.hovered !== null && this.allHandsAway()) this.setHovered(null);
      return null;
    }

    const zone = this.zoneAt(across / WIDTH);
    this.setHovered(zone && zone.enabled ? zone.id : null);
    if (!zone || !zone.enabled) return null;

    const tapped = previous > TAP_HEIGHT && height <= TAP_HEIGHT;
    if (!tapped || this.cooldown > 0) return null;
    this.cooldown = TAP_COOLDOWN;
    return decode(zone.id);
  }

  /** Zeigen statt Tippen: UV-Koordinate auf der Feldfläche. */
  hoverUV(u: number | null, v: number | null): boolean {
    if (u === null || v === null) {
      if (this.allHandsAway()) this.setHovered(null);
      return false;
    }
    const zone = this.zoneAt(u - 0.5);
    this.setHovered(zone && zone.enabled ? zone.id : null);
    return zone !== null && zone.enabled;
  }

  activateUV(u: number, v: number): ConsoleAction | null {
    void v;
    const zone = this.zoneAt(u - 0.5);
    if (!zone || !zone.enabled) return null;
    return decode(zone.id);
  }

  release(index: number): void {
    this.lastHeight[index] = Number.POSITIVE_INFINITY;
    if (this.allHandsAway()) this.setHovered(null);
  }

  get hoveredId(): string | null {
    return this.hovered;
  }

  // --- Takt ------------------------------------------------------------------

  update(): void {
    this.refreshZones();
    this.refreshStatus();
    if (this.zonesDirty) this.drawZones();
    if (this.statusDirty) this.drawStatus();
  }

  dispose(): void {
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    this.zonesTex.dispose();
    this.statusTex.dispose();
    this.root.removeFromParent();
  }

  // --- Intern -----------------------------------------------------------------

  private allHandsAway(): boolean {
    return this.lastHeight.every((h) => !Number.isFinite(h));
  }

  private setHovered(id: string | null): void {
    if (this.hovered === id) return;
    this.hovered = id;
    this.zonesDirty = true;
  }

  /** `nx` ist -0.5 .. 0.5 über die Feldbreite. */
  private zoneAt(nx: number): Zone | null {
    const i = zoneIndexAt(this.zones, nx);
    return i < 0 ? null : (this.zones[i] as Zone);
  }

  private refreshZones(): void {
    const zones = this.buildZones();
    const sig = zones.map((z) => `${z.id}${z.enabled ? 1 : 0}${z.hint}${z.advised ? '*' : ''}`).join(',');
    if (sig === this.zonesSignature) return;
    this.zonesSignature = sig;
    this.zones = zones;
    if (this.hovered && !zones.some((z) => z.id === this.hovered)) this.hovered = null;
    this.zonesDirty = true;
    this.zonesMesh.visible = zones.length > 0;
  }

  private refreshStatus(): void {
    const g = this.game;
    const sig = [
      g.phase,
      g.bet,
      g.bankroll,
      g.activeIndex,
      g.hands.length,
      g.dealerValue.total,
      g.holeHidden ? 'h' : 'o',
      Math.round(g.shoeUsed * 40),
      this.message,
      g.hands.map((_, i) => g.handValue(i).total).join('/'),
    ].join('|');
    if (sig === this.statusSignature) return;
    this.statusSignature = sig;
    this.statusDirty = true;
  }

  private buildZones(): Zone[] {
    const g = this.game;
    const advice = this.adviceAction();
    type Def = Omit<Zone, 'cx' | 'halfW'>;
    const defs: Def[] = [];

    switch (g.phase) {
      case 'buyin': {
        // Jetons kaufen. Danach liegen sie im Tablett vor dem Platz.
        for (const amount of g.buyInOptions) {
          defs.push({
            id: `buy${amount}`,
            label: String(amount),
            hint: 'Jetons kaufen',
            enabled: true,
            tone: amount === 500 ? 'gold' : 'neutral',
            advised: false,
          });
        }
        break;
      }

      case 'betting': {
        // Die Einsatzhöhe kommt aus dem Jeton-Tablett, nicht von Knöpfen.
        defs.push({
          id: 'clear',
          label: 'Zurücknehmen',
          hint: 'Jetons ins Tablett',
          enabled: g.bet > 0,
          tone: 'neutral',
          advised: false,
        });
        defs.push({
          id: 'deal',
          label: 'Geben',
          hint: g.bet >= g.rules.minBet ? `${g.bet} im Spiel` : `mind. ${g.rules.minBet} setzen`,
          enabled: g.canDeal,
          tone: 'gold',
          advised: false,
        });
        break;
      }

      case 'insurance': {
        const cost = Math.floor(g.bet / 2);
        defs.push({
          id: 'insYes',
          label: 'Versichern',
          hint: `kostet ${cost}, zahlt 2:1`,
          enabled: g.bankroll >= cost,
          tone: 'gold',
          advised: false,
        });
        defs.push({
          id: 'insNo',
          label: 'Nein',
          // Versicherung ist auf Dauer immer ein Verlustgeschäft.
          hint: 'empfohlen',
          enabled: true,
          tone: 'neutral',
          advised: this.showAdvice,
        });
        break;
      }

      case 'playerTurn': {
        const hand = g.activeHand;
        const bet = hand?.bet ?? 0;
        defs.push({
          id: 'hit',
          label: 'Karte',
          hint: 'noch eine',
          enabled: g.canAct('hit'),
          tone: 'green',
          advised: advice === 'hit',
        });
        defs.push({
          id: 'stand',
          label: 'Stehen',
          hint: 'Zug beenden',
          enabled: g.canAct('stand'),
          tone: 'red',
          advised: advice === 'stand',
        });
        defs.push({
          id: 'double',
          label: 'Doppeln',
          hint: `auf ${bet * 2}, eine Karte`,
          enabled: g.canAct('double'),
          tone: 'neutral',
          advised: advice === 'double',
        });
        defs.push({
          id: 'split',
          label: 'Teilen',
          hint: `zwei Hände, +${bet}`,
          enabled: g.canAct('split'),
          tone: 'neutral',
          advised: advice === 'split',
        });
        if (g.rules.surrender) {
          defs.push({
            id: 'surrender',
            label: 'Aufgeben',
            hint: `${Math.floor(bet / 2)} zurück`,
            enabled: g.canAct('surrender'),
            tone: 'neutral',
            advised: advice === 'surrender',
          });
        }
        break;
      }

      default:
        return [];
    }

    const slots = distributeZones(defs.length);
    return defs.map((d, i) => ({ ...d, ...(slots[i] as ZoneSlot) }));
  }

  /** Empfehlung der Basic Strategy, falls sie gerade sinnvoll ist. */
  private adviceAction(): PlayerAction | null {
    if (!this.showAdvice) return null;
    const g = this.game;
    if (g.phase !== 'playerTurn') return null;
    const hand = g.activeHand;
    const up = g.dealerUpcard;
    if (!hand || !up) return null;
    return basicStrategy(hand.cards, up, (a) => g.canAct(a));
  }

  // --- Zeichnen ------------------------------------------------------------------

  private drawZones(): void {
    this.zonesDirty = false;
    const ctx = this.zonesCtx;
    ctx.clearRect(0, 0, ZONES_PX_W, ZONES_PX_H);
    if (this.zones.length === 0) {
      this.zonesTex.needsUpdate = true;
      return;
    }

    for (const z of this.zones) {
      const cx = (z.cx + 0.5) * ZONES_PX_W;
      const w = z.halfW * 2 * ZONES_PX_W;
      const x = cx - w / 2;
      const pad = ZONES_PX_H * 0.07;
      const hot = this.hovered === z.id;

      let fill = 'rgba(10,24,17,0.74)';
      let stroke = 'rgba(217,182,95,0.5)';
      let text = '#f0e6d2';
      let hintColor = 'rgba(240,230,210,0.62)';

      if (!z.enabled) {
        fill = 'rgba(8,15,11,0.45)';
        stroke = 'rgba(140,130,110,0.2)';
        text = 'rgba(240,230,210,0.26)';
        hintColor = 'rgba(240,230,210,0.18)';
      } else if (z.tone === 'green') {
        fill = hot ? 'rgba(45,158,92,0.96)' : 'rgba(23,92,54,0.82)';
        stroke = '#49d487';
      } else if (z.tone === 'red') {
        fill = hot ? 'rgba(217,52,74,0.96)' : 'rgba(126,22,38,0.82)';
        stroke = '#ff7b8c';
      } else if (z.tone === 'gold') {
        fill = hot ? 'rgba(232,200,119,0.97)' : 'rgba(150,118,54,0.86)';
        stroke = '#ffe9a8';
        if (hot) {
          text = '#1a1510';
          hintColor = 'rgba(26,21,16,0.7)';
        }
      } else if (hot) {
        fill = 'rgba(70,64,54,0.96)';
        stroke = 'rgba(255,233,168,0.95)';
      }

      roundRect(ctx, x + 6, pad, w - 12, ZONES_PX_H - pad * 2, 16);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.lineWidth = hot ? 6 : 3;
      ctx.strokeStyle = stroke;
      ctx.stroke();

      // Empfehlung der Basic Strategy als zusätzlicher Rahmen.
      if (z.advised && z.enabled) {
        roundRect(ctx, x + 1, pad - 5, w - 2, ZONES_PX_H - pad * 2 + 10, 20);
        ctx.lineWidth = 4;
        ctx.strokeStyle = 'rgba(126,214,255,0.9)';
        ctx.stroke();
      }

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = text;
      const size = Math.min(ZONES_PX_H * 0.3, (w / Math.max(5, z.label.length)) * 1.45);
      ctx.font = `bold ${Math.round(size)}px Georgia, serif`;
      ctx.fillText(z.label, cx, ZONES_PX_H * 0.42);

      ctx.fillStyle = hintColor;
      ctx.font = `${Math.round(size * 0.52)}px Georgia, serif`;
      ctx.fillText(z.hint, cx, ZONES_PX_H * 0.72);
    }

    this.zonesTex.needsUpdate = true;
  }

  private drawStatus(): void {
    this.statusDirty = false;
    const g = this.game;
    const ctx = this.statusCtx;
    const W = STATUS_PX_W;
    const H = STATUS_PX_H;

    ctx.clearRect(0, 0, W, H);
    roundRect(ctx, 4, 4, W - 8, H - 8, 18);
    ctx.fillStyle = 'rgba(12,11,9,0.9)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(217,182,95,0.45)';
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.textBaseline = 'middle';
    const midY = H * 0.36;

    // Guthaben links.
    ctx.textAlign = 'left';
    ctx.font = `${Math.round(H * 0.15)}px Georgia, serif`;
    ctx.fillStyle = 'rgba(217,182,95,0.7)';
    ctx.fillText('GUTHABEN', 34, H * 0.19);
    ctx.font = `bold ${Math.round(H * 0.3)}px Georgia, serif`;
    ctx.fillStyle = '#f3ead6';
    ctx.fillText(String(g.bankroll), 34, midY + H * 0.14);

    // Einsatz in der Mitte.
    ctx.textAlign = 'center';
    ctx.font = `${Math.round(H * 0.15)}px Georgia, serif`;
    ctx.fillStyle = 'rgba(217,182,95,0.7)';
    ctx.fillText('EINSATZ', W * 0.37, H * 0.19);
    ctx.font = `bold ${Math.round(H * 0.3)}px Georgia, serif`;
    ctx.fillStyle = '#f3ead6';
    ctx.fillText(String(g.bet), W * 0.37, midY + H * 0.14);

    // Handwerte rechts daneben.
    if (g.hands.length > 0) {
      const dv = g.dealerValue;
      ctx.textAlign = 'left';
      ctx.font = `${Math.round(H * 0.15)}px Georgia, serif`;
      ctx.fillStyle = 'rgba(217,182,95,0.7)';
      ctx.fillText('DEALER', W * 0.52, H * 0.19);
      ctx.fillText('DU', W * 0.73, H * 0.19);

      ctx.font = `bold ${Math.round(H * 0.28)}px Georgia, serif`;
      ctx.fillStyle = '#f3ead6';
      ctx.fillText(g.holeHidden ? `${dv.total}+?` : String(dv.total), W * 0.52, midY + H * 0.14);

      let x = W * 0.73;
      for (let i = 0; i < g.hands.length; i++) {
        const v = g.handValue(i);
        const active = i === g.activeIndex && g.phase === 'playerTurn';
        const text = `${v.total}${v.soft ? '*' : ''}`;
        const tw = ctx.measureText(text).width;
        if (active) {
          roundRect(ctx, x - 10, midY - H * 0.08, tw + 20, H * 0.36, 8);
          ctx.fillStyle = 'rgba(201,162,77,0.32)';
          ctx.fill();
        }
        ctx.fillStyle = v.busted ? '#ff8b9a' : '#f3ead6';
        ctx.fillText(text, x, midY + H * 0.14);
        x += tw + 34;
      }
    }

    // Shoe-Balken ganz rechts.
    const barW = W * 0.1;
    const barX = W - 34 - barW;
    roundRect(ctx, barX, H * 0.13, barW, H * 0.12, H * 0.06);
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fill();
    const left = Math.max(0, 1 - g.shoeUsed);
    if (left > 0) {
      roundRect(ctx, barX, H * 0.13, Math.max(6, barW * left), H * 0.12, H * 0.06);
      ctx.fillStyle = left < 0.25 ? '#d9344a' : '#c9a24d';
      ctx.fill();
    }

    // Untere Zeile: was gerade passiert.
    ctx.textAlign = 'center';
    ctx.font = `${Math.round(H * 0.19)}px Georgia, serif`;
    ctx.fillStyle = '#e8c877';
    ctx.fillText(this.message || phaseText(g), W / 2, H * 0.82);

    this.statusTex.needsUpdate = true;
  }
}

/** Was der Spieler gerade tun soll oder worauf er wartet. */
function phaseText(g: Game): string {
  switch (g.phase) {
    case 'buyin':
      return 'Jetons kaufen – Betrag antippen';
    case 'betting':
      return g.bet >= g.rules.minBet
        ? 'Einsatz steht – auf "Geben" klopfen'
        : 'Jeton aus dem Tablett aufs Feld tippen';
    case 'dealing':
      return 'Karten werden gegeben';
    case 'insurance':
      return 'Dealer zeigt ein Ass – Versicherung?';
    case 'playerTurn': {
      const hand = g.activeHand;
      if (!hand) return 'Du bist dran';
      const v = g.handValue(g.activeIndex);
      const which = g.hands.length > 1 ? `Hand ${g.activeIndex + 1} – ` : '';
      return `${which}Du hast ${v.total}${v.soft ? ' (weich)' : ''}`;
    }
    case 'dealerTurn':
      return 'Dealer zieht';
    case 'payout':
      return 'Abrechnung';
    case 'shuffling':
      return 'Shoe wird gemischt';
    default:
      return '';
  }
}

/** Kurztext des empfohlenen Zuges – vom Armmenü benutzt. */
export function adviceLabel(game: Game): string {
  const hand = game.activeHand;
  const up = game.dealerUpcard;
  if (!hand || !up || game.phase !== 'playerTurn') return '';
  return ACTION_LABEL[basicStrategy(hand.cards, up, (a) => game.canAct(a))];
}

function decode(id: string): ConsoleAction | null {
  if (id.startsWith('buy')) {
    const amount = Number.parseInt(id.slice(3), 10);
    return Number.isNaN(amount) ? null : { kind: 'buyIn', amount };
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

// --- Kleinkram ------------------------------------------------------------------

function makeCanvas(w: number, h: number, scale: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.round(w * scale);
  c.height = Math.round(h * scale);
  return c;
}

function ctxOf(canvas: HTMLCanvasElement, scale: number): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D-Kontext für die Tischkonsole nicht verfügbar');
  // Immer in logischen Koordinaten zeichnen, unabhängig von der Qualitätsstufe.
  ctx.scale(scale, scale);
  return ctx;
}

function makeTexture(canvas: HTMLCanvasElement): CanvasTexture {
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.minFilter = LinearFilter;
  tex.magFilter = LinearFilter;
  tex.generateMipmaps = false;
  return tex;
}

function makeMaterial(map: CanvasTexture): MeshBasicMaterial {
  return new MeshBasicMaterial({
    map,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    fog: false,
  });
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
