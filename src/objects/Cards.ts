import {
  BoxGeometry,
  BufferAttribute,
  Euler,
  Mesh,
  MeshLambertMaterial,
  Object3D,
  Quaternion,
  Vector3,
  type Texture,
} from 'three';
import type { Card } from '../core/cards';
import { BACK_INDEX, EDGE_INDEX, cellUV } from './CardAtlas';
import {
  CARD_LENGTH,
  CARD_THICKNESS,
  CARD_WIDTH,
  shoeExit,
  type Placement,
} from './handLayout';

/**
 * Darstellung der Karten.
 *
 * Jede Karte ist ein flacher Quader. Die Deckfläche zeigt das Blatt, die
 * Unterseite die Rückseite, die Schnittkanten eine einfarbige Zelle – alles
 * aus demselben Atlas, deshalb teilen sich alle Karten ein Material und eine
 * Textur. Die Blattzuordnung steckt allein in den UV-Koordinaten, die beim
 * Austeilen neu geschrieben werden.
 *
 * Die Meshes stammen aus einem festen Pool. Während einer Runde entsteht so
 * kein einziges neues Objekt, und am Rundenende wird nichts weggeworfen.
 */

const DEAL_DURATION = 0.3;
const FLIP_DURATION = 0.34;
/** Höhe des Bogens, den eine fliegende Karte beschreibt. */
const DEAL_ARC = 0.1;

const _e = new Euler(0, 0, 0, 'YXZ');
const _from = new Vector3();
const _to = new Vector3();
const _qFrom = new Quaternion();
const _qTo = new Quaternion();

interface CardSlot {
  readonly mesh: Mesh;
  readonly geometry: BoxGeometry;
  active: boolean;
  /** Fortschritt der laufenden Bewegung, 1 = angekommen. */
  t: number;
  duration: number;
  fromPos: Vector3;
  toPos: Vector3;
  fromQuat: Quaternion;
  toQuat: Quaternion;
  /** Bogenhöhe dieser Bewegung (0 beim Umdrehen auf der Stelle). */
  arc: number;
  faceUp: boolean;
}

export class Cards {
  readonly root = new Object3D();
  private readonly material: MeshLambertMaterial;
  private readonly slots: CardSlot[] = [];
  private readonly byKey = new Map<string, CardSlot>();

  constructor(atlas: Texture, capacity = 24) {
    this.root.name = 'Cards';
    this.material = new MeshLambertMaterial({ map: atlas });

    for (let i = 0; i < capacity; i++) {
      const geometry = new BoxGeometry(CARD_WIDTH, CARD_THICKNESS, CARD_LENGTH);
      // Eigene UV-Kopie je Karte, damit das Blatt einzeln gesetzt werden kann.
      geometry.setAttribute(
        'uv',
        new BufferAttribute(new Float32Array((geometry.getAttribute('uv') as BufferAttribute).array), 2),
      );
      const mesh = new Mesh(geometry, this.material);
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.matrixAutoUpdate = true;
      this.root.add(mesh);
      this.slots.push({
        mesh,
        geometry,
        active: false,
        t: 1,
        duration: DEAL_DURATION,
        fromPos: new Vector3(),
        toPos: new Vector3(),
        fromQuat: new Quaternion(),
        toQuat: new Quaternion(),
        arc: 0,
        faceUp: true,
      });
    }
  }

  /** Eindeutiger Schlüssel einer Kartenposition im Spiel. */
  private static key(handIndex: number, cardIndex: number): string {
    return `${handIndex}:${cardIndex}`;
  }

  /**
   * Teilt eine Karte aus: Mesh holen, Blatt setzen, vom Shoe zum Zielplatz
   * fliegen lassen.
   */
  deal(
    handIndex: number,
    cardIndex: number,
    card: Card,
    faceUp: boolean,
    target: Placement,
  ): void {
    const slot = this.take();
    if (!slot) return;
    this.byKey.set(Cards.key(handIndex, cardIndex), slot);

    setCardUVs(slot.geometry, card.id);
    slot.faceUp = faceUp;
    slot.mesh.visible = true;

    const start = shoeExit();
    slot.fromPos.set(start.x, start.y, start.z);
    slot.toPos.set(target.x, target.y, target.z);
    // Startlage: verdeckt und zum Dealer ausgerichtet, wie im Shoe.
    orientation(_qFrom, start.yaw, false);
    orientation(_qTo, target.yaw, faceUp);
    slot.fromQuat.copy(_qFrom);
    slot.toQuat.copy(_qTo);
    slot.arc = DEAL_ARC;
    slot.duration = DEAL_DURATION;
    slot.t = 0;

    slot.mesh.position.copy(slot.fromPos);
    slot.mesh.quaternion.copy(slot.fromQuat);
  }

  /** Dreht eine bereits liegende Karte um (Lochkarte des Dealers). */
  flipFaceUp(handIndex: number, cardIndex: number, yaw: number): void {
    const slot = this.byKey.get(Cards.key(handIndex, cardIndex));
    if (!slot || slot.faceUp) return;
    slot.faceUp = true;
    slot.fromPos.copy(slot.mesh.position);
    slot.toPos.copy(slot.mesh.position);
    slot.fromQuat.copy(slot.mesh.quaternion);
    orientation(_qTo, yaw, true);
    slot.toQuat.copy(_qTo);
    // Beim Drehen hebt sich die Karte leicht an, sonst schneidet sie den Filz.
    slot.arc = 0.035;
    slot.duration = FLIP_DURATION;
    slot.t = 0;
  }

  /** Verschiebt eine Karte auf einen neuen Platz (z. B. nach einem Split). */
  moveTo(handIndex: number, cardIndex: number, target: Placement): void {
    const slot = this.byKey.get(Cards.key(handIndex, cardIndex));
    if (!slot) return;
    slot.fromPos.copy(slot.mesh.position);
    slot.toPos.set(target.x, target.y, target.z);
    slot.fromQuat.copy(slot.mesh.quaternion);
    orientation(_qTo, target.yaw, slot.faceUp);
    slot.toQuat.copy(_qTo);
    slot.arc = 0.05;
    slot.duration = DEAL_DURATION;
    slot.t = 0;
  }

  /**
   * Ordnet eine Karte einem anderen Schlüssel zu, ohne sie zu bewegen.
   * Nach einem Split verschieben sich die Indizes der Hände.
   */
  rekey(fromHand: number, fromCard: number, toHand: number, toCard: number): void {
    const slot = this.byKey.get(Cards.key(fromHand, fromCard));
    if (!slot) return;
    this.byKey.delete(Cards.key(fromHand, fromCard));
    this.byKey.set(Cards.key(toHand, toCard), slot);
  }

  /** Liegt noch eine Karte in Bewegung? Die UI wartet darauf. */
  get busy(): boolean {
    for (const s of this.slots) {
      if (s.active && s.t < 1) return true;
    }
    return false;
  }

  /** Alle Karten vom Tisch nehmen. */
  clear(): void {
    for (const s of this.slots) {
      s.active = false;
      s.t = 1;
      s.mesh.visible = false;
    }
    this.byKey.clear();
  }

  update(dt: number): void {
    for (const s of this.slots) {
      if (!s.active || s.t >= 1) continue;
      s.t = Math.min(1, s.t + dt / s.duration);
      const e = easeOutCubic(s.t);
      _from.copy(s.fromPos);
      _to.copy(s.toPos);
      s.mesh.position.lerpVectors(_from, _to, e);
      // Halbe Sinuswelle: am Anfang und Ende null, in der Mitte am höchsten.
      if (s.arc > 0) s.mesh.position.y += Math.sin(Math.PI * e) * s.arc;
      s.mesh.quaternion.slerpQuaternions(s.fromQuat, s.toQuat, e);
    }
  }

  dispose(): void {
    for (const s of this.slots) {
      s.geometry.dispose();
      s.mesh.removeFromParent();
    }
    this.slots.length = 0;
    this.byKey.clear();
    this.material.dispose();
  }

  private take(): CardSlot | null {
    for (const s of this.slots) {
      if (!s.active) {
        s.active = true;
        return s;
      }
    }
    // Der Pool reicht für 24 Karten; so viele liegen auch bei vier Händen nie.
    return null;
  }
}

/**
 * Lage einer Karte: erst um die Hochachse drehen, dann gegebenenfalls um die
 * eigene Längsachse kippen. Reihenfolge 'YXZ' sorgt dafür, dass die Karte um
 * ihre eigene Achse kippt und nicht um die Weltachse.
 */
function orientation(out: Quaternion, yaw: number, faceUp: boolean): Quaternion {
  _e.set(faceUp ? 0 : Math.PI, yaw, 0);
  return out.setFromEuler(_e);
}

/**
 * Schreibt die UV-Koordinaten einer Karte.
 *
 * BoxGeometry legt die Flächen in der Reihenfolge +X, -X, +Y, -Y, +Z, -Z ab,
 * je vier Eckpunkte. +Y ist die Deckfläche (das Blatt), -Y die Rückseite,
 * die übrigen vier sind die Schnittkanten.
 */
function setCardUVs(geometry: BoxGeometry, cardId: number): void {
  const uv = geometry.getAttribute('uv') as BufferAttribute;
  const arr = uv.array as Float32Array;

  const face = cellUV(cardId);
  const back = cellUV(BACK_INDEX);
  const edge = cellUV(EDGE_INDEX);
  // Kanten bekommen einen Punkt mitten in der einfarbigen Zelle, damit die
  // Filterung nie in eine Nachbarzelle greift.
  const ex = (edge.u0 + edge.u1) / 2;
  const ey = (edge.v0 + edge.v1) / 2;

  for (let f = 0; f < 6; f++) {
    const o = f * 8;
    if (f === 2) {
      // Deckfläche: so herum, dass der Kartenkopf in -Z der Karte liegt.
      writeQuad(arr, o, face.u0, face.v0, face.u1, face.v1, false);
    } else if (f === 3) {
      // Unterseite: gespiegelt, sonst steht die Rückseite falsch herum.
      writeQuad(arr, o, back.u0, back.v0, back.u1, back.v1, true);
    } else {
      for (let i = 0; i < 4; i++) {
        arr[o + i * 2] = ex;
        arr[o + i * 2 + 1] = ey;
      }
    }
  }
  uv.needsUpdate = true;
}

/**
 * Eckenreihenfolge einer BoxGeometry-Fläche: oben-links, oben-rechts,
 * unten-links, unten-rechts (im UV-Sinn).
 */
function writeQuad(
  arr: Float32Array,
  o: number,
  u0: number,
  v0: number,
  u1: number,
  v1: number,
  mirror: boolean,
): void {
  const a = mirror ? u1 : u0;
  const b = mirror ? u0 : u1;
  arr[o + 0] = a;
  arr[o + 1] = v1;
  arr[o + 2] = b;
  arr[o + 3] = v1;
  arr[o + 4] = a;
  arr[o + 5] = v0;
  arr[o + 6] = b;
  arr[o + 7] = v0;
}

function easeOutCubic(t: number): number {
  const u = 1 - t;
  return 1 - u * u * u;
}
