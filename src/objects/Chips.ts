import {
  Color,
  CylinderGeometry,
  InstancedMesh,
  MeshLambertMaterial,
  Object3D,
} from 'three';
import { CHIP_VALUES } from '../core/rules';

/**
 * Jetonstapel als ein einziger InstancedMesh.
 *
 * Alle Chips teilen sich Geometrie und Material; die Farbe steckt pro Instanz
 * in `instanceColor`. Damit kostet der gesamte Tisch voller Chips genau einen
 * Draw Call, egal wie viele Stapel liegen.
 */

export const CHIP_RADIUS = 0.0195;
export const CHIP_HEIGHT = 0.0033;

/** Farbe je Stückelung – die üblichen Casinofarben. */
export const CHIP_COLORS: Readonly<Record<number, number>> = {
  5: 0xc2182b,
  25: 0x1f7a44,
  100: 0x1a1a1f,
  500: 0x5b2a86,
};

const _dummy = new Object3D();
const _color = new Color();

/**
 * Zerlegt einen Betrag gierig in möglichst große Stückelungen.
 * Beträge unter der kleinsten Stückelung werden auf einen Chip aufgerundet,
 * damit ein Einsatz nie unsichtbar bleibt.
 */
export function denominate(amount: number, out: number[]): number[] {
  out.length = 0;
  let rest = Math.max(0, Math.round(amount));
  for (let i = CHIP_VALUES.length - 1; i >= 0; i--) {
    const v = CHIP_VALUES[i] as number;
    while (rest >= v) {
      rest -= v;
      out.push(v);
      // Ein Stapel über 24 Chips wird unleserlich hoch.
      if (out.length >= 24) return out;
    }
  }
  if (rest > 0 && out.length < 24) out.push(CHIP_VALUES[0] as number);
  return out;
}

interface Stack {
  x: number;
  y: number;
  z: number;
  readonly values: number[];
}

export class Chips {
  readonly mesh: InstancedMesh;
  private readonly geometry: CylinderGeometry;
  private readonly material: MeshLambertMaterial;
  private readonly stacks = new Map<string, Stack>();
  private readonly scratch: number[] = [];
  private dirty = true;

  constructor(capacity = 160) {
    // 14 Seiten reichen: ein Chip ist im Spiel keine zwei Zentimeter groß.
    this.geometry = new CylinderGeometry(CHIP_RADIUS, CHIP_RADIUS, CHIP_HEIGHT, 14);
    this.material = new MeshLambertMaterial();
    this.mesh = new InstancedMesh(this.geometry, this.material, capacity);
    this.mesh.name = 'Chips';
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
  }

  /** Stapel setzen oder aktualisieren. Betrag 0 entfernt ihn. */
  setStack(id: string, amount: number, x: number, y: number, z: number): void {
    if (amount <= 0) {
      if (this.stacks.delete(id)) this.dirty = true;
      return;
    }
    denominate(amount, this.scratch);
    let stack = this.stacks.get(id);
    if (!stack) {
      stack = { x, y, z, values: [] };
      this.stacks.set(id, stack);
    }
    stack.x = x;
    stack.y = y;
    stack.z = z;
    stack.values.length = 0;
    for (const v of this.scratch) stack.values.push(v);
    this.dirty = true;
  }

  removeStack(id: string): void {
    if (this.stacks.delete(id)) this.dirty = true;
  }

  clear(): void {
    if (this.stacks.size === 0) return;
    this.stacks.clear();
    this.dirty = true;
  }

  /** Schreibt die Instanzmatrizen neu, aber nur wenn sich etwas geändert hat. */
  update(): void {
    if (!this.dirty) return;
    this.dirty = false;

    let i = 0;
    const max = this.mesh.instanceMatrix.count;
    for (const stack of this.stacks.values()) {
      for (let c = 0; c < stack.values.length && i < max; c++, i++) {
        const value = stack.values[c] as number;
        // Chips leicht gegeneinander verdreht stapeln – sieht echter aus und
        // verhindert, dass die Kanten als eine Fläche verschmelzen.
        _dummy.position.set(stack.x, stack.y + CHIP_HEIGHT * (c + 0.5), stack.z);
        _dummy.rotation.set(0, c * 0.31, 0);
        _dummy.updateMatrix();
        this.mesh.setMatrixAt(i, _dummy.matrix);
        _color.setHex(CHIP_COLORS[value] ?? 0x888888);
        this.mesh.setColorAt(i, _color);
      }
      if (i >= max) break;
    }
    this.mesh.count = i;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
    this.mesh.dispose();
  }
}
