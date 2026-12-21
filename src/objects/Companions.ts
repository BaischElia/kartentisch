import {
  CanvasTexture,
  LinearFilter,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  Object3D,
  PlaneGeometry,
  SRGBColorSpace,
  Vector3,
  type BufferGeometry,
} from 'three';
import { DEALER_SEAT, type Game, type PlayerAction } from '../core/game';
import { Rng } from '../core/rng';
import { SEATED_EYE_HEIGHT, SEATS, TABLE_HEIGHT, type SeatLayout } from '../scene/layout';
import {
  NOMINAL_NECK_HEIGHT,
  buildCharacter,
  rollLook,
  type CharacterParts,
} from './CharacterBuilder';

/**
 * Die Mitspieler am Tisch.
 *
 * Jede Figur besteht aus drei Meshes – Rumpf, Kopf, rechte Hand – die sich ein
 * Material teilen. Das kostet drei Draw Calls je Figur; bei vier Mitspielern
 * also zwölf, plus einen für alle Namensschilder zusammen.
 *
 * Belebt wird nicht durch eine Animationsdatei, sondern durch wenige Regeln:
 * Atmen, Blick auf das, was gerade passiert, ein Klopfen beim Ziehen, ein
 * Zurücklehnen beim Stehen und eine kurze Reaktion auf das Ergebnis. Genau
 * diese Kleinigkeiten unterscheiden eine Figur von einer Puppe.
 */

/**
 * Höhe des Figurenursprungs. So gewählt, dass eine Figur mittlerer Größe die
 * Augen auf derselben Höhe hat wie der sitzende Spieler. Kleinere und größere
 * Figuren weichen dadurch um wenige Zentimeter ab – genau wie echte Menschen.
 */
const SEAT_ORIGIN_Y = SEATED_EYE_HEIGHT - NOMINAL_NECK_HEIGHT;
/** Lokale Höhe, auf der die Unterarme auf dem Filz liegen. */
const ARM_REST_Y = TABLE_HEIGHT + 0.012 - SEAT_ORIGIN_Y;
/**
 * Die Sitze liegen 0.42 m außerhalb des Tischrandes. So weit zurückgelehnt
 * säße eine Figur mit den Armen in der Luft, deshalb rückt sie an die Kante
 * heran – wie jemand, der sich zum Spielen vorbeugt.
 */
const SEAT_FORWARD = 0.22;

const NAMEPLATE_PX_W = 256;
const NAMEPLATE_PX_H = 96;

/** Ruhewinkel des rechten Unterarms: flach nach vorn. */
const HAND_REST_X = Math.PI / 2;

type Mood = 'ruhig' | 'freude' | 'aerger' | 'denkt';

interface Companion {
  readonly seat: number;
  readonly layout: SeatLayout;
  readonly root: Object3D;
  readonly body: Mesh;
  readonly headPivot: Object3D;
  readonly handPivot: Object3D;
  readonly plate: Mesh;
  readonly plateTex: CanvasTexture;
  readonly plateCtx: CanvasRenderingContext2D;
  readonly geometries: BufferGeometry[];
  readonly rng: Rng;
  /** Phasenversatz, damit nicht alle im Gleichtakt atmen. */
  readonly breathOffset: number;
  /** Wohin die Figur gerade schaut, in Weltkoordinaten. */
  readonly lookTarget: Vector3;
  mood: Mood;
  moodTimer: number;
  /** Fortschritt der Klopf- oder Winkbewegung, -1 = keine. */
  gesture: number;
  gestureKind: PlayerAction | null;
  plateSignature: string;
}

const _target = new Vector3();
const _flat = new Vector3();

export class Companions {
  readonly root = new Object3D();
  private readonly material: MeshLambertMaterial;
  private readonly plateMaterialProto: MeshBasicMaterial;
  private readonly list: Companion[] = [];
  private readonly unsubscribe: (() => void)[] = [];
  private readonly plateGeo = new PlaneGeometry(0.17, 0.064);
  private time = 0;
  private showPlates = true;
  private reactions = true;

  constructor(
    private readonly game: Game,
    private readonly scale = 1,
  ) {
    this.root.name = 'Companions';
    this.material = new MeshLambertMaterial({ vertexColors: true });
    this.plateMaterialProto = new MeshBasicMaterial({
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      fog: false,
    });

    const e = game.events;
    this.unsubscribe.push(
      e.on('spotAction', (p) => this.onAction(p.seat, p.action)),
      e.on('spotSettled', (p) => this.onSettled(p.seat, p.net)),
      e.on('turnChanged', () => this.refreshPlates()),
      e.on('phaseChanged', () => this.refreshPlates()),
    );
  }

  setNameplatesVisible(value: boolean): void {
    this.showPlates = value;
    for (const c of this.list) c.plate.visible = value;
  }

  setReactions(value: boolean): void {
    this.reactions = value;
  }

  /** Figuren für die besetzten Plätze erzeugen. Bestehende bleiben stehen. */
  sync(seed: number): void {
    const wanted = this.game.spots.filter((s) => !s.isHuman).map((s) => s.seat);

    // Überzählige abräumen.
    for (let i = this.list.length - 1; i >= 0; i--) {
      const c = this.list[i] as Companion;
      if (!wanted.includes(c.seat)) {
        this.destroy(c);
        this.list.splice(i, 1);
      }
    }
    // Fehlende bauen.
    for (const seat of wanted) {
      if (this.list.some((c) => c.seat === seat)) continue;
      this.list.push(this.create(seat, seed));
    }
    this.refreshPlates();
  }

  /** Alle Figuren neu würfeln – anderes Aussehen, gleiche Plätze. */
  reroll(seed: number): void {
    for (const c of this.list) this.destroy(c);
    this.list.length = 0;
    this.sync(seed);
  }

  update(dt: number, headPosition: Vector3): void {
    this.time += dt;
    const activeSeat = this.game.activeSeat;

    for (const c of this.list) {
      // --- Atmen: der Rumpf hebt und senkt sich minimal ---------------------
      const breath = Math.sin((this.time + c.breathOffset) * 1.7) * 0.012;
      c.body.scale.set(1, 1 + breath, 1);
      c.body.position.y = breath * 0.1;

      // --- Blick ---------------------------------------------------------------
      this.pickLookTarget(c, activeSeat, headPosition);
      this.turnHeadTowards(c, dt);

      // --- Gesten ----------------------------------------------------------------
      if (c.gesture >= 0) {
        c.gesture += dt / 0.55;
        if (c.gesture >= 1) {
          c.gesture = -1;
          c.gestureKind = null;
          c.handPivot.rotation.set(0, 0, 0);
          c.handPivot.position.y = 0;
        } else {
          this.applyGesture(c);
        }
      }

      // --- Stimmung ----------------------------------------------------------------
      if (c.moodTimer > 0) {
        c.moodTimer -= dt;
        if (c.moodTimer <= 0) {
          c.mood = 'ruhig';
          this.refreshPlate(c);
        }
      }
      // Freude und Ärger wirken auf die Haltung des ganzen Oberkörpers.
      const lean = c.mood === 'freude' ? 0.1 : c.mood === 'aerger' ? -0.09 : 0;
      c.root.rotation.x += (lean - c.root.rotation.x) * Math.min(1, dt * 4);
    }
  }

  dispose(): void {
    for (const off of this.unsubscribe) off();
    this.unsubscribe.length = 0;
    for (const c of this.list) this.destroy(c);
    this.list.length = 0;
    this.plateGeo.dispose();
    this.material.dispose();
    this.plateMaterialProto.dispose();
  }

  // --- Aufbau ----------------------------------------------------------------

  private create(seat: number, seed: number): Companion {
    const layout = SEATS[seat] ?? (SEATS[0] as SeatLayout);
    const spot = this.game.spotAt(seat);
    // Aussehen aus Sitz und Seed: dieselbe Zahl ergibt dieselbe Person.
    const look = rollLook((Math.imul(seed, 668265263) + seat * 97) >>> 0);
    const parts: CharacterParts = buildCharacter(look, ARM_REST_Y);

    const root = new Object3D();
    root.name = `Companion${seat}`;
    const fx = -Math.sin(layout.yaw);
    const fz = -Math.cos(layout.yaw);
    root.position.set(
      layout.eye[0] + fx * SEAT_FORWARD,
      SEAT_ORIGIN_Y,
      layout.eye[2] + fz * SEAT_FORWARD,
    );
    root.rotation.y = layout.yaw;

    const body = new Mesh(parts.body, this.material);
    body.frustumCulled = false;

    const headPivot = new Object3D();
    headPivot.position.y = parts.neckHeight;
    const head = new Mesh(parts.head, this.material);
    head.frustumCulled = false;
    headPivot.add(head);

    const handPivot = new Object3D();
    handPivot.position.set(parts.elbow[0], parts.elbow[1], parts.elbow[2]);
    // Der Unterarm liegt in Ruhe waagerecht nach vorn auf dem Tisch.
    handPivot.rotation.x = HAND_REST_X;
    const hand = new Mesh(parts.hand, this.material);
    hand.frustumCulled = false;
    handPivot.add(hand);

    root.add(body, headPivot, handPivot);
    this.root.add(root);

    // --- Namensschild ---------------------------------------------------------
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(NAMEPLATE_PX_W * this.scale);
    canvas.height = Math.round(NAMEPLATE_PX_H * this.scale);
    const plateCtx = canvas.getContext('2d');
    if (!plateCtx) throw new Error('2D-Kontext für das Namensschild nicht verfügbar');
    plateCtx.scale(this.scale, this.scale);

    const plateTex = new CanvasTexture(canvas);
    plateTex.colorSpace = SRGBColorSpace;
    plateTex.minFilter = LinearFilter;
    plateTex.magFilter = LinearFilter;
    plateTex.generateMipmaps = false;

    const plateMat = this.plateMaterialProto.clone();
    plateMat.map = plateTex;
    const plate = new Mesh(this.plateGeo, plateMat);
    // Flach auf dem Filz vor dem Platz, damit es nichts verdeckt.
    plate.rotation.x = -Math.PI / 2;
    plate.position.set(
      layout.betSpot[0] - fx * 0.11,
      TABLE_HEIGHT + 0.0013,
      layout.betSpot[2] - fz * 0.11,
    );
    plate.rotation.z = 0;
    plate.renderOrder = 50;
    plate.frustumCulled = false;
    plate.visible = this.showPlates;
    // Das Schild steht im Weltraum, nicht im Figurenraum: Es soll sich nicht
    // mitneigen, wenn die Figur sich vorbeugt.
    const plateHolder = new Object3D();
    plateHolder.rotation.y = layout.yaw;
    plateHolder.add(plate);
    this.root.add(plateHolder);

    const companion: Companion = {
      seat,
      layout,
      root,
      body,
      headPivot,
      handPivot,
      plate,
      plateTex,
      plateCtx,
      geometries: [parts.body, parts.head, parts.hand],
      rng: new Rng((seed + seat * 7919) >>> 0),
      breathOffset: (seat * 1.7) % 6.28,
      lookTarget: new Vector3(0, TABLE_HEIGHT + 0.1, 0),
      mood: 'ruhig',
      moodTimer: 0,
      gesture: -1,
      gestureKind: null,
      plateSignature: '',
    };
    void spot;
    this.drawPlate(companion);
    return companion;
  }

  private destroy(c: Companion): void {
    for (const g of c.geometries) g.dispose();
    (c.plate.material as MeshBasicMaterial).dispose();
    c.plateTex.dispose();
    c.root.removeFromParent();
    c.plate.parent?.removeFromParent();
  }

  // --- Verhalten ----------------------------------------------------------------

  /**
   * Wohin geschaut wird: auf den Platz, der am Zug ist; sonst auf die
   * Dealerhand; und ab und zu kurz zum Spieler herüber.
   */
  private pickLookTarget(c: Companion, activeSeat: number, headPosition: Vector3): void {
    // Gelegentlicher Seitenblick zum Menschen – wirkt sofort lebendig.
    const glance = Math.sin((this.time + c.breathOffset * 3) * 0.23) > 0.93;
    if (glance) {
      c.lookTarget.copy(headPosition);
      return;
    }
    if (activeSeat === c.seat) {
      // Auf die eigenen Karten.
      c.lookTarget.set(c.layout.betSpot[0], TABLE_HEIGHT + 0.03, c.layout.betSpot[2]);
      return;
    }
    if (activeSeat !== DEALER_SEAT) {
      const other = SEATS[activeSeat];
      if (other) {
        c.lookTarget.set(other.betSpot[0], TABLE_HEIGHT + 0.08, other.betSpot[2]);
        return;
      }
    }
    // Sonst zum Dealer.
    c.lookTarget.set(0, TABLE_HEIGHT + 0.22, -0.9);
  }

  /** Kopf weich zum Ziel drehen, mit begrenztem Winkel – kein Eulenhals. */
  private turnHeadTowards(c: Companion, dt: number): void {
    c.headPivot.updateMatrixWorld(true);
    _target.copy(c.lookTarget);
    c.headPivot.parent?.worldToLocal(_target);
    _flat.copy(_target).sub(c.headPivot.position);

    const yaw = Math.atan2(_flat.x, _flat.z) - Math.PI;
    const pitch = Math.atan2(_flat.y, Math.hypot(_flat.x, _flat.z));

    const clampedYaw = clamp(wrapAngle(yaw), -1.1, 1.1);
    const clampedPitch = clamp(-pitch, -0.55, 0.45);

    const k = Math.min(1, dt * 3.2);
    c.headPivot.rotation.y += wrapAngle(clampedYaw - c.headPivot.rotation.y) * k;
    c.headPivot.rotation.x += (clampedPitch - c.headPivot.rotation.x) * k;
  }

  private onAction(seat: number, action: PlayerAction): void {
    const c = this.list.find((x) => x.seat === seat);
    if (!c) return;
    c.gesture = 0;
    c.gestureKind = action;
    if (action === 'hit' || action === 'double') c.mood = 'denkt';
    c.moodTimer = 1.2;
    this.refreshPlate(c);
  }

  private onSettled(seat: number, net: number): void {
    const c = this.list.find((x) => x.seat === seat);
    if (!c) return;
    if (this.reactions) {
      c.mood = net > 0 ? 'freude' : net < 0 ? 'aerger' : 'ruhig';
      c.moodTimer = 2.4;
    }
    this.refreshPlate(c);
  }

  /**
   * Klopfen für "Karte", flaches Wischen für "Stehen" – die echten
   * Handzeichen am Blackjacktisch.
   */
  private applyGesture(c: Companion): void {
    const t = c.gesture;
    const base = HAND_REST_X;
    switch (c.gestureKind) {
      case 'hit':
      case 'double': {
        // Zwei kurze Schläge auf den Filz.
        const beat = Math.abs(Math.sin(t * Math.PI * 2));
        c.handPivot.rotation.x = base - beat * 0.3;
        c.handPivot.position.y = -beat * 0.012;
        break;
      }
      case 'stand':
      case 'surrender': {
        // Flach seitwärts wischen.
        const sweep = Math.sin(t * Math.PI);
        c.handPivot.rotation.z = sweep * 0.5;
        c.handPivot.rotation.x = base + sweep * 0.12;
        break;
      }
      case 'split': {
        const spread = Math.sin(t * Math.PI);
        c.handPivot.rotation.z = -spread * 0.35;
        c.handPivot.rotation.x = base - spread * 0.18;
        break;
      }
      default:
        break;
    }
  }

  // --- Namensschilder ----------------------------------------------------------

  private refreshPlates(): void {
    for (const c of this.list) this.refreshPlate(c);
  }

  private refreshPlate(c: Companion): void {
    const spot = this.game.spotAt(c.seat);
    if (!spot) return;
    const v = this.game.spotHandValue(c.seat, spot.active);
    const active = this.game.activeSeat === c.seat;
    const sig = `${spot.name}|${spot.bet}|${v.total}|${spot.hands.length}|${active ? 1 : 0}|${c.mood}`;
    if (sig === c.plateSignature) return;
    c.plateSignature = sig;
    this.drawPlate(c);
  }

  private drawPlate(c: Companion): void {
    const spot = this.game.spotAt(c.seat);
    const ctx = c.plateCtx;
    const W = NAMEPLATE_PX_W;
    const H = NAMEPLATE_PX_H;
    ctx.clearRect(0, 0, W, H);
    if (!spot || !this.showPlates) {
      c.plateTex.needsUpdate = true;
      return;
    }

    const active = this.game.activeSeat === c.seat;
    roundRect(ctx, 3, 3, W - 6, H - 6, 12);
    ctx.fillStyle = active ? 'rgba(201,162,77,0.3)' : 'rgba(10,14,11,0.62)';
    ctx.fill();
    ctx.lineWidth = active ? 4 : 2;
    ctx.strokeStyle = active ? '#ffe9a8' : 'rgba(217,182,95,0.35)';
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 32px Georgia, serif';
    ctx.fillStyle = moodColor(c.mood);
    ctx.fillText(spot.name, W / 2, H * 0.34);

    ctx.font = '24px Georgia, serif';
    ctx.fillStyle = 'rgba(243,234,214,0.78)';
    const v = this.game.spotHandValue(c.seat, spot.active);
    const line =
      spot.hands.length === 0
        ? 'setzt aus'
        : v.total > 0
          ? `${v.total}${v.busted ? ' — weg' : ''}   •   ${spot.bet}`
          : `Einsatz ${spot.bet}`;
    ctx.fillText(line, W / 2, H * 0.7);

    c.plateTex.needsUpdate = true;
  }
}

function moodColor(mood: Mood): string {
  switch (mood) {
    case 'freude':
      return '#8ce8a8';
    case 'aerger':
      return '#ff9aa6';
    case 'denkt':
      return '#e8c877';
    default:
      return '#f3ead6';
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Winkel auf -PI..PI bringen, damit die Drehung den kurzen Weg nimmt. */
function wrapAngle(a: number): number {
  let x = a;
  while (x > Math.PI) x -= Math.PI * 2;
  while (x < -Math.PI) x += Math.PI * 2;
  return x;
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
