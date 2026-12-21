import { AmbientLight, Object3D, SpotLight } from 'three';
import { TABLE_HEIGHT } from './layout';

/**
 * Beleuchtung der Lounge.
 *
 * Bewusst nur EIN dynamisches Licht (der Spot über dem Tisch) plus ein
 * Ambient-Term. Alles andere – Wandschein, Tischvignette, Kontaktschatten –
 * steckt gebacken in den Texturen. Echtzeit-Schatten sind komplett aus:
 * Sie kosten auf der Quest einen zusätzlichen Renderpass pro Auge.
 */
export class Lighting {
  readonly root = new Object3D();
  readonly spot: SpotLight;
  readonly ambient: AmbientLight;

  constructor() {
    this.root.name = 'Lighting';

    // Warmes Grundlicht, damit nichts komplett schwarz absäuft.
    this.ambient = new AmbientLight(0x8e7149, 1.9);
    this.root.add(this.ambient);

    // Spot über der Tischmitte – der einzige dynamische Lichtkegel.
    this.spot = new SpotLight(0xffd9a0, 26, 7.0, Math.PI / 4.0, 0.8, 1.3);
    this.spot.position.set(0, 2.45, 0.05);
    this.spot.castShadow = false;
    this.root.add(this.spot);

    const target = new Object3D();
    target.position.set(0, TABLE_HEIGHT, 0.05);
    this.root.add(target);
    this.spot.target = target;
  }

  dispose(): void {
    this.spot.dispose();
    this.ambient.dispose();
  }
}
