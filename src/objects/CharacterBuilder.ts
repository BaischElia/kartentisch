import {
  BufferGeometry,
  Color,
  CylinderGeometry,
  Float32BufferAttribute,
  Matrix4,
  SphereGeometry,
  type BufferAttribute,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Rng } from '../core/rng';

/**
 * Baut eine stilisierte Figur aus Grundkörpern zusammen.
 *
 * Alles ist prozedural: keine heruntergeladenen Modelle, keine Texturen. Die
 * Farbe steckt in den Vertexfarben, deshalb teilen sich sämtliche Figuren ein
 * einziges Material.
 *
 * Bewusst stilisiert statt halbrealistisch. Ein ungelenkes Menschenmodell
 * fällt in VR sofort unangenehm auf; klare Formen mit guter Silhouette nicht.
 *
 * Jede Figur zerfällt in drei Teile, damit sich Kopf und Hand bewegen können,
 * ohne dass pro Frame Geometrie neu gerechnet werden muss:
 *   body  Rumpf, Schultern, Oberarme, linke Hand – atmet
 *   head  Kopf, Haar, Augen – dreht sich zum Geschehen
 *   hand  rechter Unterarm und Hand – klopft und winkt
 */

export interface CharacterParts {
  readonly body: BufferGeometry;
  readonly head: BufferGeometry;
  readonly hand: BufferGeometry;
  /** Lokale Höhe des Kopfgelenks über dem Figurenursprung. */
  readonly neckHeight: number;
  /** Lokaler Ansatz des rechten Unterarms. */
  readonly elbow: readonly [number, number, number];
}

/** Hauttöne, bewusst breit gestreut. */
const SKIN: readonly number[] = [
  0xf2d3b6, 0xe8c09a, 0xd9a87c, 0xbb8259, 0x8d5a38, 0x5f3a24, 0x3d2418,
];

/** Anzugfarben – gedeckt, passend zur Lounge. */
const SUIT: readonly number[] = [
  0x23262e, 0x1b2430, 0x2e2a33, 0x3a2b24, 0x1f2a24, 0x33202a, 0x2b2b2b,
];

/** Hemd- und Blusenfarben. */
const SHIRT: readonly number[] = [
  0xf0ece2, 0xdfe6ef, 0xe9dfe6, 0xd8e2db, 0xf2e3cf, 0xcfd6e0,
];

/** Haarfarben. */
const HAIR: readonly number[] = [
  0x1a1410, 0x2e2018, 0x4a3122, 0x6b4a2a, 0x8a6a3a, 0xb09060, 0x9a9a9a, 0xe0ddd6,
];

export type HairStyle = 'kurz' | 'kappe' | 'dutt' | 'glatze' | 'lang';

export interface CharacterLook {
  readonly skin: number;
  readonly suit: number;
  readonly shirt: number;
  readonly hair: number;
  readonly hairStyle: HairStyle;
  /** Gesamtgröße, 0.92 bis 1.08. */
  readonly scale: number;
  /** Schulterbreite, 0.9 bis 1.12. */
  readonly build: number;
}

/** Ein Aussehen aus einem Seed ableiten – gleiche Zahl, gleiche Person. */
export function rollLook(seed: number): CharacterLook {
  const rng = new Rng(seed);
  const styles: HairStyle[] = ['kurz', 'kappe', 'dutt', 'glatze', 'lang'];
  return {
    skin: SKIN[rng.int(SKIN.length)] as number,
    suit: SUIT[rng.int(SUIT.length)] as number,
    shirt: SHIRT[rng.int(SHIRT.length)] as number,
    hair: HAIR[rng.int(HAIR.length)] as number,
    hairStyle: styles[rng.int(styles.length)] as HairStyle,
    scale: 0.92 + rng.next() * 0.16,
    build: 0.9 + rng.next() * 0.22,
  };
}

// --- Bauhilfen ----------------------------------------------------------------

const _m = new Matrix4();
const _c = new Color();

/** Färbt eine Geometrie ein und hängt sie an die Sammlung. */
function add(
  into: BufferGeometry[],
  geo: BufferGeometry,
  color: number,
  transform?: Matrix4,
): void {
  if (transform) geo.applyMatrix4(transform);
  const count = geo.getAttribute('position').count;
  const colors = new Float32Array(count * 3);
  _c.setHex(color).convertSRGBToLinear();
  for (let i = 0; i < count; i++) {
    colors[i * 3] = _c.r;
    colors[i * 3 + 1] = _c.g;
    colors[i * 3 + 2] = _c.b;
  }
  geo.setAttribute('color', new Float32BufferAttribute(colors, 3));
  // Ohne UVs scheitert das Zusammenführen, weil die Attribute nicht passen.
  if (!geo.getAttribute('uv')) {
    geo.setAttribute('uv', new Float32BufferAttribute(new Float32Array(count * 2), 2));
  }
  into.push(geo);
}

/** Kegelstumpf, der Standardbaustein für Gliedmaßen und Rumpf. */
function limb(rTop: number, rBottom: number, height: number, segments = 10): CylinderGeometry {
  const g = new CylinderGeometry(rTop, rBottom, height, segments, 1, false);
  // Ursprung an das untere Ende legen, das macht das Setzen einfacher.
  g.translate(0, height / 2, 0);
  return g;
}

function ball(radius: number, segments = 12): SphereGeometry {
  return new SphereGeometry(radius, segments, Math.max(6, segments / 2));
}

function at(x: number, y: number, z: number): Matrix4 {
  return _m.identity().makeTranslation(x, y, z).clone();
}

/** Halshöhe einer Figur mit Größe 1 – die Aufrufer brauchen sie zum Setzen. */
export const NOMINAL_NECK_HEIGHT = 0.572;

/**
 * Setzt eine Figur zusammen. Der Ursprung liegt auf Sitzhöhe in der Mitte des
 * Stuhls; der Oberkörper beginnt bei y = 0.
 *
 * `armRestY` ist die lokale Höhe, auf der die Unterarme liegen – also die
 * Tischplatte, umgerechnet in den Figurenraum. Die Oberarme werden danach
 * ausgerichtet und in der Länge angepasst, damit Schulter und Ellbogen
 * wirklich zusammenhängen statt zu schweben.
 */
export function buildCharacter(look: CharacterLook, armRestY: number): CharacterParts {
  const s = look.scale;
  const shoulderW = 0.185 * look.build * s;
  const torsoH = 0.46 * s;
  const neckH = torsoH + 0.045 * s;
  const headR = 0.093 * s;

  // --- Rumpf ---------------------------------------------------------------
  const bodyParts: BufferGeometry[] = [];

  // Der Oberkörper läuft nach oben leicht zusammen – das liest sich als Anzug.
  add(bodyParts, limb(shoulderW * 0.95, shoulderW * 0.78, torsoH, 14), look.suit);

  // Hemddreieck vorn: eine flache Kugel, in den Rumpf eingelassen.
  const chest = ball(shoulderW * 0.42, 10);
  chest.scale(0.75, 1.5, 0.4);
  add(bodyParts, chest, look.shirt, at(0, torsoH * 0.72, shoulderW * 0.62));

  // Kragen.
  const collar = limb(shoulderW * 0.4, shoulderW * 0.46, 0.035 * s, 12);
  add(bodyParts, collar, look.shirt, at(0, torsoH - 0.01 * s, 0));

  // Hals.
  add(bodyParts, limb(0.036 * s, 0.042 * s, 0.05 * s, 10), look.skin, at(0, torsoH + 0.02 * s, 0));

  // Schultern.
  for (const side of [-1, 1]) {
    add(bodyParts, ball(0.055 * s, 10), look.suit, at(side * shoulderW * 0.88, torsoH * 0.9, 0));
  }

  // Oberarme: Richtung und Länge ergeben sich aus Schulter und Ellbogen.
  const shoulderY = torsoH * 0.88;
  const elbowZ = 0.035 * s;
  const foreLen = 0.19 * s;
  const dy = armRestY - shoulderY;
  const upperLen = Math.max(0.08 * s, Math.hypot(dy, elbowZ));
  // Ein um X gedrehter Zylinder zeigt nach (0, cos, sin) – daraus der Winkel.
  const upperAngle = Math.atan2(elbowZ, dy);
  for (const side of [-1, 1]) {
    const upper = limb(0.042 * s, 0.05 * s, upperLen, 8);
    const t = new Matrix4()
      .makeTranslation(side * shoulderW * 0.86, shoulderY, 0)
      .multiply(new Matrix4().makeRotationX(upperAngle));
    add(bodyParts, upper, look.suit, t);
  }

  // Linker Unterarm und Hand liegen fest auf dem Tisch.
  const leftX = -shoulderW * 0.74;
  const leftFore = limb(0.038 * s, 0.042 * s, foreLen, 8);
  const leftT = new Matrix4()
    .makeTranslation(leftX, armRestY, elbowZ)
    .multiply(new Matrix4().makeRotationX(Math.PI / 2));
  add(bodyParts, leftFore, look.suit, leftT);
  const leftHand = ball(0.044 * s, 8);
  leftHand.scale(0.85, 0.55, 1.15);
  add(bodyParts, leftHand, look.skin, at(leftX, armRestY, elbowZ + foreLen));

  // --- Kopf ------------------------------------------------------------------
  const headParts: BufferGeometry[] = [];
  const skull = ball(headR, 16);
  // Menschenköpfe sind höher als breit und hinten etwas länger.
  skull.scale(0.92, 1.06, 0.98);
  add(headParts, skull, look.skin);

  // Nase: winzig, aber sie gibt dem Profil eine Richtung.
  const nose = ball(headR * 0.17, 6);
  nose.scale(0.8, 0.9, 1.5);
  add(headParts, nose, look.skin, at(0, -headR * 0.05, headR * 0.92));

  // Augen als flache dunkle Linsen.
  for (const side of [-1, 1]) {
    const eye = ball(headR * 0.15, 8);
    eye.scale(1.25, 0.72, 0.5);
    add(headParts, eye, 0x1a1a20, at(side * headR * 0.36, headR * 0.12, headR * 0.84));
  }

  addHair(headParts, look, headR);

  // --- Rechter Unterarm mit Hand --------------------------------------------
  // Eigenes Teil, damit die Figur klopfen und winken kann.
  const handParts: BufferGeometry[] = [];
  const fore = limb(0.038 * s, 0.042 * s, foreLen, 8);
  add(handParts, fore, look.suit);
  const palm = ball(0.044 * s, 8);
  palm.scale(0.85, 0.6, 1.1);
  add(handParts, palm, look.skin, at(0, foreLen, 0));

  return {
    body: merge(bodyParts),
    head: merge(headParts),
    hand: merge(handParts),
    neckHeight: neckH + headR * 0.72,
    elbow: [shoulderW * 0.74, armRestY, elbowZ],
  };
}

function addHair(into: BufferGeometry[], look: CharacterLook, headR: number): void {
  if (look.hairStyle === 'glatze') return;

  // Grundkappe: obere Halbkugel, etwas größer als der Schädel.
  const capHeight = look.hairStyle === 'kurz' ? 0.55 : 0.75;
  const cap = new SphereGeometry(headR * 1.04, 16, 10, 0, Math.PI * 2, 0, Math.PI * capHeight);
  cap.scale(0.95, 1.08, 1.0);
  add(into, cap, look.hair, at(0, headR * 0.02, 0));

  if (look.hairStyle === 'dutt') {
    const bun = ball(headR * 0.42, 10);
    add(into, bun, look.hair, at(0, headR * 0.55, -headR * 0.95));
  } else if (look.hairStyle === 'lang') {
    // Zwei Strähnen seitlich bis auf die Schultern.
    for (const side of [-1, 1]) {
      const strand = limb(headR * 0.3, headR * 0.26, headR * 1.9, 8);
      add(into, strand, look.hair, at(side * headR * 0.78, -headR * 1.75, -headR * 0.12));
    }
    const back = ball(headR * 0.75, 10);
    back.scale(1.0, 1.5, 0.7);
    add(into, back, look.hair, at(0, -headR * 0.5, -headR * 0.7));
  } else if (look.hairStyle === 'kappe') {
    // Breitere Kappe mit angedeutetem Scheitel.
    const side = ball(headR * 0.5, 8);
    side.scale(1.4, 0.8, 1.1);
    add(into, side, look.hair, at(0, headR * 0.5, -headR * 0.2));
  }
}

function merge(parts: BufferGeometry[]): BufferGeometry {
  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) throw new Error('Figurenteile ließen sich nicht zusammenführen');
  merged.computeVertexNormals();
  // Die Normalen zeigen nach dem Zusammenführen korrekt; Position bleibt wie gebaut.
  (merged.getAttribute('position') as BufferAttribute).needsUpdate = true;
  return merged;
}
