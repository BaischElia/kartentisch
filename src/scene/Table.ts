import {
  BufferAttribute,
  BufferGeometry,
  CylinderGeometry,
  DoubleSide,
  ExtrudeGeometry,
  Float32BufferAttribute,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  Object3D,
  PlaneGeometry,
  Shape,
  ShapeGeometry,
  type Material,
  type Texture,
  type Vector2,
} from 'three';
import {
  FELT_UV_MIN_X,
  FELT_UV_MIN_Z,
  FELT_UV_SPAN_X,
  FELT_UV_SPAN_Z,
  TABLE_HEIGHT,
  TABLE_RADIUS_X,
  TABLE_RADIUS_Z,
  TABLE_RIM_WIDTH,
  TABLE_SLAB_THICKNESS,
} from './layout';
import { buildTableOutline, offsetPolygonInward } from './tableShape';
import type { TextureFactory } from './textures/TextureFactory';

/** Höhe, um die sich der gepolsterte Rand über den Filz wölbt. */
const RIM_RISE = 0.028;

/**
 * Der Blackjack-Tisch: Korpus (Holz), Filzfläche mit Aufdrucken,
 * gepolsterter Lederrand und Säulenfuß.
 *
 * Insgesamt 5 Draw Calls, alle Materialien ohne Echtzeit-Schatten.
 */
export class Table {
  readonly root = new Object3D();
  private readonly disposables: (BufferGeometry | Material)[] = [];
  private readonly feltMaterial: MeshLambertMaterial;

  constructor(textures: TextureFactory) {
    this.root.name = 'Table';

    const outline = buildTableOutline();
    const feltOutline = offsetPolygonInward(outline, TABLE_RIM_WIDTH);

    // --- Korpus ----------------------------------------------------------
    const bodyShape = new Shape(outline as Vector2[]);
    const bodyGeo = new ExtrudeGeometry(bodyShape, {
      depth: TABLE_SLAB_THICKNESS,
      bevelEnabled: true,
      bevelThickness: 0.012,
      bevelSize: 0.008,
      bevelSegments: 1,
      curveSegments: 1,
    });
    bodyGeo.rotateX(-Math.PI / 2);
    // Die Fase ragt über den Extrusionsbereich hinaus, deshalb nicht blind um
    // TABLE_HEIGHT schieben, sondern die Bounding-Box-Oberkante ausrichten.
    bodyGeo.computeBoundingBox();
    const bodyTop = bodyGeo.boundingBox?.max.y ?? 0;
    bodyGeo.translate(0, TABLE_HEIGHT - bodyTop, 0);
    const woodTex = textures.wood();
    woodTex.repeat.set(1.6, 1.6);
    const bodyMat = new MeshLambertMaterial({ map: woodTex });
    const body = new Mesh(bodyGeo, bodyMat);
    body.matrixAutoUpdate = false;
    body.updateMatrix();
    this.root.add(body);
    this.disposables.push(bodyGeo, bodyMat);

    // --- Filz ------------------------------------------------------------
    const feltShape = new Shape(feltOutline);
    const feltGeo = new ShapeGeometry(feltShape, 1);
    feltGeo.rotateX(-Math.PI / 2);
    feltGeo.translate(0, TABLE_HEIGHT + 0.0015, 0);
    remapFeltUVs(feltGeo);
    this.feltMaterial = new MeshLambertMaterial({ map: textures.felt('green') });
    const felt = new Mesh(feltGeo, this.feltMaterial);
    felt.matrixAutoUpdate = false;
    felt.updateMatrix();
    felt.renderOrder = 0;
    this.root.add(felt);
    this.disposables.push(feltGeo, this.feltMaterial);

    // --- Gepolsterter Rand ------------------------------------------------
    const rimGeo = buildRimGeometry(outline, feltOutline);
    const leatherTex = textures.leather();
    leatherTex.repeat.set(16, 1);
    const rimMat = new MeshLambertMaterial({ map: leatherTex });
    const rim = new Mesh(rimGeo, rimMat);
    rim.matrixAutoUpdate = false;
    rim.updateMatrix();
    this.root.add(rim);
    this.disposables.push(rimGeo, rimMat);

    // --- Säulenfuß ---------------------------------------------------------
    const pedestalGeo = new CylinderGeometry(0.17, 0.32, TABLE_HEIGHT - TABLE_SLAB_THICKNESS, 16, 1, true);
    pedestalGeo.translate(0, (TABLE_HEIGHT - TABLE_SLAB_THICKNESS) / 2, 0);
    const pedestalMat = new MeshLambertMaterial({
      map: textures.wood(),
      color: 0x9c8468,
      side: DoubleSide,
    });
    const pedestal = new Mesh(pedestalGeo, pedestalMat);
    pedestal.matrixAutoUpdate = false;
    pedestal.updateMatrix();
    this.root.add(pedestal);
    this.disposables.push(pedestalGeo, pedestalMat);

    // --- Kontaktschatten auf dem Boden (gefaked, kein Echtzeit-Schatten) ---
    const shadowGeo = new PlaneGeometry(TABLE_RADIUS_X * 2.9, TABLE_RADIUS_Z * 2.7);
    shadowGeo.rotateX(-Math.PI / 2);
    shadowGeo.translate(0, 0.012, 0.1);
    const shadowMat = new MeshBasicMaterial({
      map: textures.blobShadow(),
      transparent: true,
      depthWrite: false,
      opacity: 0.55,
    });
    const shadow = new Mesh(shadowGeo, shadowMat);
    shadow.matrixAutoUpdate = false;
    shadow.updateMatrix();
    shadow.renderOrder = -1;
    this.root.add(shadow);
    this.disposables.push(shadowGeo, shadowMat);
  }

  /** Filztextur austauschen (z. B. beim Wechsel der Qualitätsstufe). */
  setFeltTexture(tex: Texture): void {
    this.feltMaterial.map = tex;
    this.feltMaterial.needsUpdate = true;
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
    this.disposables.length = 0;
  }
}

/**
 * Mappt die Filz-UVs auf den Bezugsrahmen der Filztextur.
 * ShapeGeometry liefert UVs in Formkoordinaten; nach rotateX(-90°) gilt
 * Welt-X = position.x und Welt-Z = position.z.
 */
function remapFeltUVs(geo: BufferGeometry): void {
  const pos = geo.getAttribute('position');
  const uv = geo.getAttribute('uv') as BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const u = (x - FELT_UV_MIN_X) / FELT_UV_SPAN_X;
    // v = 1 an der Dealerkante: die Textur hat den Dealerbereich oben im Bild.
    const v = 1 - (z - FELT_UV_MIN_Z) / FELT_UV_SPAN_Z;
    uv.setXY(i, u, v);
  }
  uv.needsUpdate = true;
}

/**
 * Gepolsterter Rand als gelofteter Streifen zwischen Außenumriss und
 * Filzkante: außen auf Tischhöhe, in der Mitte erhöht (Polster), innen
 * wieder bündig mit dem Filz.
 */
function buildRimGeometry(outer: readonly Vector2[], inner: readonly Vector2[]): BufferGeometry {
  const n = outer.length;
  // Querschnitt: [Anteil nach innen, Höhe über Tischplatte]
  const profile: readonly (readonly [number, number])[] = [
    [0.0, -0.004],
    [0.18, RIM_RISE * 0.72],
    [0.5, RIM_RISE],
    [0.82, RIM_RISE * 0.66],
    [1.0, 0.0],
  ];
  const rings = profile.length;

  const positions = new Float32Array(n * rings * 3);
  const uvs = new Float32Array(n * rings * 2);

  for (let i = 0; i < n; i++) {
    const o = outer[i] as Vector2;
    const inn = inner[i] as Vector2;
    const u = i / (n - 1);
    for (let r = 0; r < rings; r++) {
      const entry = profile[r] as readonly [number, number];
      const t = entry[0];
      const h = entry[1];
      const x = o.x + (inn.x - o.x) * t;
      const ys = o.y + (inn.y - o.y) * t;
      const idx = (i * rings + r) * 3;
      positions[idx] = x;
      positions[idx + 1] = TABLE_HEIGHT + h;
      positions[idx + 2] = -ys; // Form-Y -> Welt-(-Z)
      const uvIdx = (i * rings + r) * 2;
      uvs[uvIdx] = u;
      uvs[uvIdx + 1] = r / (rings - 1);
    }
  }

  const indices: number[] = [];
  for (let i = 0; i < n; i++) {
    const iNext = (i + 1) % n; // geschlossener Ring
    for (let r = 0; r < rings - 1; r++) {
      const a = i * rings + r;
      const b = iNext * rings + r;
      const c = iNext * rings + r + 1;
      const d = i * rings + r + 1;
      indices.push(a, b, c, a, c, d);
    }
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}
