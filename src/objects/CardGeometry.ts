import {
  BufferAttribute,
  ExtrudeGeometry,
  Shape,
  Vector2,
  type BufferGeometry,
} from 'three';
import { BACK_INDEX, cellUV, EDGE_INDEX } from './CardAtlas';
import { CARD_LENGTH, CARD_THICKNESS, CARD_WIDTH } from './handLayout';

/**
 * Kartengeometrie mit echter abgerundeter Silhouette.
 *
 * Ein Quader mit aufgemalten Ecken sieht von der Seite falsch aus: Die
 * Silhouette bleibt eckig, und genau die fällt in VR sofort auf. Deshalb wird
 * ein abgerundetes Rechteck extrudiert – Deckfläche, Bodenfläche und eine
 * umlaufende Schnittkante.
 *
 * Die Geometrie entsteht genau einmal als Vorlage. Jede Karte bekommt davon
 * eine Kopie der UV-Koordinaten; welches Blatt sie zeigt, ist dann nur noch
 * eine affine Abbildung dieser Koordinaten auf die passende Atlas-Zelle.
 * Beim Austeilen wird also nie Geometrie neu gebaut.
 */

/** Eckenradius in Metern – echte Pokerkarten liegen bei etwa 3 mm. */
const CORNER_RADIUS = 0.0032;
/** Segmente je Ecke. Vier reichen; die Ecke ist drei Millimeter groß. */
const CORNER_SEGMENTS = 4;

/**
 * Kennzeichnung der Fläche, zu der ein Vertex gehört, versteckt im v-Kanal
 * der Vorlage:
 *   v in [0, 1]  Deckfläche (Blatt)
 *   v in [2, 3]  Bodenfläche (Rückseite), um 2 verschoben
 *   v = -1       Schnittkante
 */
const BACK_TAG = 2;
const EDGE_TAG = -1;

function roundedRectShape(w: number, l: number, r: number): Shape {
  const hw = w / 2;
  const hl = l / 2;
  const rr = Math.min(r, hw, hl);
  const s = new Shape();
  s.moveTo(-hw + rr, -hl);
  s.lineTo(hw - rr, -hl);
  s.quadraticCurveTo(hw, -hl, hw, -hl + rr);
  s.lineTo(hw, hl - rr);
  s.quadraticCurveTo(hw, hl, hw - rr, hl);
  s.lineTo(-hw + rr, hl);
  s.quadraticCurveTo(-hw, hl, -hw, hl - rr);
  s.lineTo(-hw, -hl + rr);
  s.quadraticCurveTo(-hw, -hl, -hw, -hl + rr);
  return s;
}

/**
 * UV-Erzeuger, der statt fertiger Atlas-Koordinaten normierte Werte mit
 * Flächenkennung schreibt. Die eigentliche Zuordnung zum Blatt passiert
 * später in `applyCardUVs`.
 */
const taggingUVGenerator = {
  generateTopUV(
    _geometry: ExtrudeGeometry,
    vertices: number[],
    indexA: number,
    indexB: number,
    indexC: number,
  ): Vector2[] {
    const out: Vector2[] = [];
    for (const i of [indexA, indexB, indexC]) {
      const x = vertices[i * 3] as number;
      const y = vertices[i * 3 + 1] as number;
      const z = vertices[i * 3 + 2] as number;
      const nu = (x + CARD_WIDTH / 2) / CARD_WIDTH;
      const nv = (y + CARD_LENGTH / 2) / CARD_LENGTH;
      // z = 0 ist die Bodenfläche, z = depth die Deckfläche.
      const isBack = z < CARD_THICKNESS / 2;
      // Die Rückseite wird von unten betrachtet und erscheint sonst spiegelverkehrt.
      out.push(new Vector2(isBack ? 1 - nu : nu, isBack ? nv + BACK_TAG : nv));
    }
    return out;
  },

  generateSideWallUV(): Vector2[] {
    const p = new Vector2(0.5, EDGE_TAG);
    return [p.clone(), p.clone(), p.clone(), p.clone()];
  },
};

/** Baut die Vorlage. Einmal pro Sitzung, nicht pro Karte. */
export function createCardGeometry(): ExtrudeGeometry {
  const shape = roundedRectShape(CARD_WIDTH, CARD_LENGTH, CORNER_RADIUS);
  const geometry = new ExtrudeGeometry(shape, {
    depth: CARD_THICKNESS,
    bevelEnabled: false,
    curveSegments: CORNER_SEGMENTS,
    steps: 1,
    UVGenerator: taggingUVGenerator,
  });

  // Extrudiert wird entlang +Z; die Karte soll aber flach liegen.
  // Eine Drehung um -90 Grad um X bildet +Z auf +Y ab.
  geometry.translate(0, 0, -CARD_THICKNESS / 2);
  geometry.rotateX(-Math.PI / 2);
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * Schreibt die UV-Koordinaten einer Karte, ausgehend von den normierten
 * Werten der Vorlage.
 */
export function applyCardUVs(
  target: BufferGeometry,
  template: Float32Array,
  cardId: number,
): void {
  const uv = target.getAttribute('uv') as BufferAttribute;
  const arr = uv.array as Float32Array;

  const face = cellUV(cardId);
  const back = cellUV(BACK_INDEX);
  const edge = cellUV(EDGE_INDEX);
  const ex = (edge.u0 + edge.u1) / 2;
  const ey = (edge.v0 + edge.v1) / 2;

  for (let i = 0; i < arr.length; i += 2) {
    const u = template[i] as number;
    const v = template[i + 1] as number;

    if (v === EDGE_TAG) {
      arr[i] = ex;
      arr[i + 1] = ey;
    } else if (v >= BACK_TAG) {
      const nv = v - BACK_TAG;
      arr[i] = back.u0 + u * (back.u1 - back.u0);
      arr[i + 1] = back.v0 + nv * (back.v1 - back.v0);
    } else {
      arr[i] = face.u0 + u * (face.u1 - face.u0);
      arr[i + 1] = face.v0 + v * (face.v1 - face.v0);
    }
  }
  uv.needsUpdate = true;
}
