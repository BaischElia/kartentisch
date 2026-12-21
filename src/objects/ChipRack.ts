import {
  BoxGeometry,
  Color,
  CylinderGeometry,
  InstancedMesh,
  Mesh,
  MeshLambertMaterial,
  Object3D,
  Vector3,
} from 'three';
import { CHIP_VALUES } from '../core/rules';
import { TABLE_HEIGHT, type SeatLayout } from '../scene/layout';
import { CHIP_HEIGHT, CHIP_RADIUS, CHIP_COLORS } from './Chips';

/**
 * Das eigene Jeton-Tablett vor dem Platz.
 *
 * Nach dem Kauf liegen die Jetons wirklich auf dem Tisch, nach Stückelung
 * sortiert. Ein Einsatz entsteht, indem man einen Stapel antippt – der
 * oberste Jeton wandert dann aufs Einsatzfeld. Tippt man auf den Einsatz,
 * kommt der oberste Jeton zurück ins Tablett.
 *
 * Alle Jetons sind Instanzen eines einzigen Meshes, die Mulde ist ein
 * schlichter Rahmen: zusammen drei Draw Calls, unabhängig von der Chipzahl.
 */

/** Breite des Tabletts. */
const RACK_WIDTH = 0.3;
const RACK_DEPTH = 0.075;
/** Abstand vom Einsatzfeld, Richtung Spieler und zur Seite. */
const RACK_OFFSET_FORWARD = 0.2;
const RACK_OFFSET_SIDE = 0.27;
/** Höchste sichtbare Jetonzahl je Mulde; darüber zeigt eine Zahl den Rest. */
const MAX_VISIBLE = 14;
/** Sperrzeit nach einem Griff, damit ein Tippen einen Jeton bewegt. */
const TAP_COOLDOWN = 0.28;
/** Ab dieser Höhe über der Mulde gilt die Hand als darüber. */
const HOVER_HEIGHT = 0.16;
const TAP_HEIGHT = 0.045;

const _local = new Vector3();
const _dummy = new Object3D();
const _color = new Color();

export class ChipRack {
  readonly root = new Object3D();
  private readonly chips: InstancedMesh;
  private readonly tray: Mesh;
  private readonly chipGeo: CylinderGeometry;
  private readonly chipMat: MeshLambertMaterial;
  private readonly trayGeo: BoxGeometry;
  private readonly trayMat: MeshLambertMaterial;

  /** Anzahl Jetons je Stückelung im Tablett. */
  private readonly counts: number[] = CHIP_VALUES.map(() => 0);
  private dirty = true;
  private cooldown = 0;
  private readonly lastHeight = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
  private hoveredSlot = -1;

  constructor() {
    this.root.name = 'ChipRack';

    this.chipGeo = new CylinderGeometry(CHIP_RADIUS, CHIP_RADIUS, CHIP_HEIGHT, 14);
    this.chipMat = new MeshLambertMaterial();
    this.chips = new InstancedMesh(this.chipGeo, this.chipMat, CHIP_VALUES.length * MAX_VISIBLE);
    this.chips.count = 0;
    this.chips.frustumCulled = false;

    // Flache Mulde als Unterlage, damit die Stapel nicht im Nichts stehen.
    this.trayGeo = new BoxGeometry(RACK_WIDTH, 0.008, RACK_DEPTH);
    this.trayMat = new MeshLambertMaterial({ color: 0x241a12 });
    this.tray = new Mesh(this.trayGeo, this.trayMat);
    this.tray.position.y = 0.004;
    this.tray.frustumCulled = false;

    this.root.add(this.tray, this.chips);
  }

  /** Tablett neben das Einsatzfeld legen, zur rechten Hand des Spielers. */
  placeAt(seat: SeatLayout): void {
    const fx = -Math.sin(seat.yaw);
    const fz = -Math.cos(seat.yaw);
    // Rechts steht senkrecht auf vorn.
    const rx = -fz;
    const rz = fx;
    this.root.position.set(
      seat.betSpot[0] - fx * RACK_OFFSET_FORWARD + rx * RACK_OFFSET_SIDE,
      TABLE_HEIGHT,
      seat.betSpot[2] - fz * RACK_OFFSET_FORWARD + rz * RACK_OFFSET_SIDE,
    );
    this.root.rotation.set(0, seat.yaw, 0);
    this.root.updateMatrixWorld(true);
  }

  /**
   * Guthaben in Jetons umlegen. Wird nach dem Kauf und nach jeder Abrechnung
   * aufgerufen, damit das Tablett immer dem Guthaben entspricht.
   */
  setBankroll(amount: number): void {
    let rest = Math.max(0, Math.floor(amount));
    for (let i = CHIP_VALUES.length - 1; i >= 0; i--) {
      const v = CHIP_VALUES[i] as number;
      // Die größte Stückelung nimmt den Rest auf, die kleineren bleiben
      // handlich – sonst hätte man bei 2500 nur noch lila Jetons.
      const want = i === CHIP_VALUES.length - 1 ? Math.floor(rest / v) : Math.min(8, Math.floor(rest / v));
      this.counts[i] = want;
      rest -= want * v;
    }
    // Was übrig bleibt, kommt als kleinste Stückelung dazu.
    if (rest > 0) {
      const small = CHIP_VALUES[0] as number;
      this.counts[0] = (this.counts[0] ?? 0) + Math.ceil(rest / small);
    }
    this.dirty = true;
  }

  /** Welcher Wert liegt in der Mulde unter dieser Position? 0 = keine. */
  valueAtSlot(slot: number): number {
    if (slot < 0 || slot >= CHIP_VALUES.length) return 0;
    if ((this.counts[slot] ?? 0) <= 0) return 0;
    return CHIP_VALUES[slot] as number;
  }

  get hoveredValue(): number {
    return this.valueAtSlot(this.hoveredSlot);
  }

  tick(dt: number): void {
    if (this.cooldown > 0) this.cooldown = Math.max(0, this.cooldown - dt);
  }

  /**
   * Hand gegen das Tablett prüfen. Liefert den Wert des gegriffenen Jetons
   * oder 0. Ein Griff ist dieselbe Abwärtsbewegung wie auf den Aktionsfeldern.
   */
  probe(index: number, worldPos: Vector3): number {
    _local.copy(worldPos);
    this.root.worldToLocal(_local);

    const inRack =
      Math.abs(_local.x) <= RACK_WIDTH / 2 + 0.02 &&
      Math.abs(_local.z) <= RACK_DEPTH / 2 + 0.03 &&
      _local.y >= -0.02 &&
      _local.y <= HOVER_HEIGHT;

    const previous = this.lastHeight[index] ?? Number.POSITIVE_INFINITY;
    this.lastHeight[index] = inRack ? _local.y : Number.POSITIVE_INFINITY;

    if (!inRack) {
      if (this.allHandsAway()) this.setHovered(-1);
      return 0;
    }

    const slot = this.slotAt(_local.x);
    this.setHovered(slot);
    const value = this.valueAtSlot(slot);
    if (value === 0) return 0;

    const tapped = previous > TAP_HEIGHT && _local.y <= TAP_HEIGHT;
    if (!tapped || this.cooldown > 0) return 0;
    this.cooldown = TAP_COOLDOWN;
    return value;
  }

  release(index: number): void {
    this.lastHeight[index] = Number.POSITIVE_INFINITY;
    if (this.allHandsAway()) this.setHovered(-1);
  }

  update(): void {
    this.root.visible = this.counts.some((c) => c > 0);
    if (!this.dirty) return;
    this.dirty = false;

    let i = 0;
    const slotW = RACK_WIDTH / CHIP_VALUES.length;
    for (let s = 0; s < CHIP_VALUES.length; s++) {
      const count = Math.min(MAX_VISIBLE, this.counts[s] ?? 0);
      const x = -RACK_WIDTH / 2 + slotW * (s + 0.5);
      const hot = this.hoveredSlot === s;
      for (let c = 0; c < count; c++) {
        _dummy.position.set(x, 0.008 + CHIP_HEIGHT * (c + 0.5), 0);
        // Leicht gegeneinander verdreht stapeln – sieht echter aus.
        _dummy.rotation.set(0, c * 0.29, 0);
        _dummy.updateMatrix();
        this.chips.setMatrixAt(i, _dummy.matrix);
        _color.setHex(CHIP_COLORS[CHIP_VALUES[s] as number] ?? 0x888888);
        // Der Stapel unter der Hand wird aufgehellt.
        if (hot) _color.offsetHSL(0, 0, 0.16);
        this.chips.setColorAt(i, _color);
        i++;
      }
    }
    this.chips.count = i;
    this.chips.instanceMatrix.needsUpdate = true;
    if (this.chips.instanceColor) this.chips.instanceColor.needsUpdate = true;
  }

  dispose(): void {
    this.chipGeo.dispose();
    this.chipMat.dispose();
    this.chips.dispose();
    this.trayGeo.dispose();
    this.trayMat.dispose();
    this.root.removeFromParent();
  }

  // --- Intern ---------------------------------------------------------------

  private allHandsAway(): boolean {
    return this.lastHeight.every((h) => !Number.isFinite(h));
  }

  private setHovered(slot: number): void {
    if (this.hoveredSlot === slot) return;
    this.hoveredSlot = slot;
    this.dirty = true;
  }

  /** Mulde unter einer lokalen X-Koordinate. */
  private slotAt(x: number): number {
    const n = CHIP_VALUES.length;
    const slotW = RACK_WIDTH / n;
    const i = Math.floor((x + RACK_WIDTH / 2) / slotW);
    return i >= 0 && i < n ? i : -1;
  }
}
