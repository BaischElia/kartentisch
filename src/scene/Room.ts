import {
  BoxGeometry,
  BufferGeometry,
  CylinderGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  Object3D,
  PlaneGeometry,
  Quaternion,
  Vector3,
  type Material,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { ROOM_DEPTH, ROOM_HEIGHT, ROOM_WIDTH } from './layout';
import type { TextureFactory } from './textures/TextureFactory';
import type { QualitySettings } from '../perf/quality';

/**
 * Die High-Roller-Lounge: Boden, vier Wände, Decke und ein paar
 * Messing-Wandleuchten.
 *
 * Die vier Wände werden zu EINER Geometrie zusammengeführt (1 Draw Call);
 * die Leuchten laufen über InstancedMesh. Das Licht an den Wänden ist in die
 * Textur gebacken, die Leuchten selbst sind nur emissive Geometrie – sie
 * beleuchten nichts und kosten daher nichts.
 */
export class Room {
  readonly root = new Object3D();
  private readonly disposables: (BufferGeometry | Material)[] = [];
  private readonly decorations: Object3D[] = [];

  constructor(textures: TextureFactory, quality: QualitySettings) {
    this.root.name = 'Room';

    // --- Boden -------------------------------------------------------------
    const floorGeo = new PlaneGeometry(ROOM_WIDTH, ROOM_DEPTH);
    floorGeo.rotateX(-Math.PI / 2);
    const carpet = textures.carpet();
    carpet.repeat.set(ROOM_WIDTH / 1.6, ROOM_DEPTH / 1.6);
    const floorMat = new MeshLambertMaterial({ map: carpet });
    const floor = new Mesh(floorGeo, floorMat);
    floor.matrixAutoUpdate = false;
    floor.updateMatrix();
    this.root.add(floor);
    this.disposables.push(floorGeo, floorMat);

    // --- Wände (zusammengeführt) -------------------------------------------
    const wallGeos: BufferGeometry[] = [];
    const half = { x: ROOM_WIDTH / 2, z: ROOM_DEPTH / 2 };
    const walls: { w: number; rotY: number; pos: [number, number, number] }[] = [
      { w: ROOM_WIDTH, rotY: 0, pos: [0, ROOM_HEIGHT / 2, -half.z] },
      { w: ROOM_WIDTH, rotY: Math.PI, pos: [0, ROOM_HEIGHT / 2, half.z] },
      { w: ROOM_DEPTH, rotY: Math.PI / 2, pos: [-half.x, ROOM_HEIGHT / 2, 0] },
      { w: ROOM_DEPTH, rotY: -Math.PI / 2, pos: [half.x, ROOM_HEIGHT / 2, 0] },
    ];
    for (const wall of walls) {
      const g = new PlaneGeometry(wall.w, ROOM_HEIGHT);
      // UVs so skalieren, dass die Paneelbreite überall gleich bleibt.
      scaleUVs(g, wall.w / 1.8, 1);
      g.rotateY(wall.rotY);
      g.translate(wall.pos[0], wall.pos[1], wall.pos[2]);
      wallGeos.push(g);
    }
    const wallGeo = mergeGeometries(wallGeos, false);
    for (const g of wallGeos) g.dispose();
    if (!wallGeo) throw new Error('Wandgeometrien konnten nicht zusammengeführt werden');
    // Unbeleuchtetes Material: das Wandlicht steckt komplett in der Textur.
    // Spart die gesamte Lichtberechnung für die größte Fläche der Szene.
    const wallMat = new MeshBasicMaterial({ map: textures.wall() });
    const wallMesh = new Mesh(wallGeo, wallMat);
    wallMesh.matrixAutoUpdate = false;
    wallMesh.updateMatrix();
    this.root.add(wallMesh);
    this.disposables.push(wallGeo, wallMat);

    // --- Decke --------------------------------------------------------------
    const ceilGeo = new PlaneGeometry(ROOM_WIDTH, ROOM_DEPTH);
    ceilGeo.rotateX(Math.PI / 2);
    ceilGeo.translate(0, ROOM_HEIGHT, 0);
    const ceilMat = new MeshBasicMaterial({ color: 0x1a1109 });
    const ceiling = new Mesh(ceilGeo, ceilMat);
    ceiling.matrixAutoUpdate = false;
    ceiling.updateMatrix();
    this.root.add(ceiling);
    this.disposables.push(ceilGeo, ceilMat);

    if (quality.decorations) this.addSconces();
  }

  /**
   * Wandleuchten: Messingkörper + leuchtender Schirm, je als InstancedMesh.
   * Macht 2 Draw Calls für 6 Leuchten.
   */
  private addSconces(): void {
    const positions: { pos: Vector3; rotY: number }[] = [];
    const hx = ROOM_WIDTH / 2 - 0.08;
    const hz = ROOM_DEPTH / 2 - 0.08;
    const y = 1.95;
    for (const z of [-1.5, 1.5]) {
      positions.push({ pos: new Vector3(-hx, y, z), rotY: Math.PI / 2 });
      positions.push({ pos: new Vector3(hx, y, z), rotY: -Math.PI / 2 });
    }
    positions.push({ pos: new Vector3(-1.8, y, -hz), rotY: 0 });
    positions.push({ pos: new Vector3(1.8, y, -hz), rotY: 0 });

    const armGeo = new BoxGeometry(0.05, 0.22, 0.05);
    const armMat = new MeshLambertMaterial({ color: 0x8a6b2f });
    const arms = new InstancedMesh(armGeo, armMat, positions.length);

    const shadeGeo = new CylinderGeometry(0.062, 0.046, 0.14, 10, 1, true);
    const shadeMat = new MeshBasicMaterial({ color: 0xffd9a0 });
    const shades = new InstancedMesh(shadeGeo, shadeMat, positions.length);

    const m = new Matrix4();
    const q = new Quaternion();
    const scale = new Vector3(1, 1, 1);
    positions.forEach((p, i) => {
      q.setFromAxisAngle(new Vector3(0, 1, 0), p.rotY);
      m.compose(p.pos, q, scale);
      arms.setMatrixAt(i, m);
      const shadePos = p.pos.clone().add(new Vector3(0, 0.2, 0));
      m.compose(shadePos, q, scale);
      shades.setMatrixAt(i, m);
    });
    arms.instanceMatrix.needsUpdate = true;
    shades.instanceMatrix.needsUpdate = true;
    arms.frustumCulled = false;
    shades.frustumCulled = false;

    this.root.add(arms, shades);
    this.decorations.push(arms, shades);
    this.disposables.push(armGeo, armMat, shadeGeo, shadeMat);
  }

  /** Deko zur Laufzeit an-/abschalten (Qualitätsstufe). */
  setDecorationsVisible(visible: boolean): void {
    for (const d of this.decorations) d.visible = visible;
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
    this.disposables.length = 0;
  }
}

function scaleUVs(geo: BufferGeometry, su: number, sv: number): void {
  const uv = geo.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv);
  }
  uv.needsUpdate = true;
}
