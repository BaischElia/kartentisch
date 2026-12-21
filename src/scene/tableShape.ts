import { Vector2 } from 'three';
import {
  TABLE_DEALER_EDGE_Z,
  TABLE_DEALER_NOTCH,
  TABLE_RADIUS_X,
  TABLE_RADIUS_Z,
} from './layout';

/**
 * Umriss der Tischplatte als 2D-Polygon.
 *
 * Koordinatensystem der Form: x = Welt-X, y = -Welt-Z.
 * Grund: ExtrudeGeometry/ShapeGeometry entstehen in der XY-Ebene und werden
 * mit rotateX(-90°) flach gelegt; dabei wird Form-Y zu Welt-(-Z).
 *
 * Der Umriss besteht aus dem elliptischen Spielerbogen und der geraden
 * Dealerkante mit konkaver Nische.
 */
export function buildTableOutline(arcSegments = 48, edgeSegments = 10): Vector2[] {
  const rx = TABLE_RADIUS_X;
  const rz = TABLE_RADIUS_Z;
  const dealerZ = TABLE_DEALER_EDGE_Z;

  // Parameterwinkel, an dem die Ellipse die Dealerkante schneidet.
  const sinT = Math.max(-1, Math.min(1, dealerZ / rz));
  const t0 = Math.asin(sinT);          // negativ, rechte Dealerecke
  const t1 = Math.PI - t0;             // linke Dealerecke
  const xEdge = rx * Math.cos(t0);     // halbe Breite der Dealerkante

  const points: Vector2[] = [];

  // Spielerbogen: rechte Dealerecke -> vorn -> linke Dealerecke.
  for (let i = 0; i <= arcSegments; i++) {
    const t = t0 + ((t1 - t0) * i) / arcSegments;
    const x = rx * Math.cos(t);
    const z = rz * Math.sin(t);
    points.push(new Vector2(x, -z));
  }

  // Dealerkante zurück, mit Nische (wölbt sich zur Tischmitte hin).
  for (let i = 1; i < edgeSegments; i++) {
    const u = i / edgeSegments;              // 0 = linke Ecke, 1 = rechte Ecke
    const x = -xEdge + 2 * xEdge * u;
    const bulge = TABLE_DEALER_NOTCH * (1 - (x / xEdge) ** 2);
    const z = dealerZ + bulge;
    points.push(new Vector2(x, -z));
  }

  return points;
}

/**
 * Verschiebt ein geschlossenes Polygon um `dist` nach innen (Winkelhalbierende
 * der angrenzenden Kanten). Für konvexe bis leicht konkave Umrisse wie den
 * Tisch völlig ausreichend und ohne Fremdbibliothek.
 */
export function offsetPolygonInward(points: readonly Vector2[], dist: number): Vector2[] {
  const n = points.length;
  // Umlaufsinn bestimmen (Schuhbandformel): bestimmt, welche Seite "innen" ist.
  let area2 = 0;
  for (let i = 0; i < n; i++) {
    const a = points[i] as Vector2;
    const b = points[(i + 1) % n] as Vector2;
    area2 += a.x * b.y - b.x * a.y;
  }
  const sign = area2 >= 0 ? 1 : -1;

  const out: Vector2[] = [];
  for (let i = 0; i < n; i++) {
    const prev = points[(i - 1 + n) % n] as Vector2;
    const cur = points[i] as Vector2;
    const next = points[(i + 1) % n] as Vector2;

    // Kantennormalen (nach innen zeigend).
    const n1 = edgeNormal(prev, cur, sign);
    const n2 = edgeNormal(cur, next, sign);
    const bis = n1.clone().add(n2);
    if (bis.lengthSq() < 1e-12) {
      out.push(cur.clone());
      continue;
    }
    bis.normalize();
    // Kompensation für den Knickwinkel, damit der Versatz überall `dist` ist.
    const cos = Math.max(0.2, bis.dot(n1));
    out.push(cur.clone().addScaledVector(bis, dist / cos));
  }
  return out;
}

function edgeNormal(a: Vector2, b: Vector2, sign: number): Vector2 {
  const ex = b.x - a.x;
  const ey = b.y - a.y;
  const len = Math.hypot(ex, ey) || 1;
  // Linksnormale der Kante, per sign auf "innen" gedreht.
  return new Vector2((-ey / len) * sign, (ex / len) * sign);
}
