import type { PerspectiveCamera, WebGLRenderer } from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TABLE_HEIGHT } from '../scene/layout';

/**
 * Desktop-Fallback: Umsehen und Zoomen per Maus, damit ohne Headset
 * entwickelt und getestet werden kann. In VR wird das komplett abgeschaltet.
 */
export class DesktopControls {
  readonly controls: OrbitControls;

  constructor(camera: PerspectiveCamera, renderer: WebGLRenderer) {
    this.controls = new OrbitControls(camera, renderer.domElement);
    this.controls.target.set(0, TABLE_HEIGHT + 0.05, 0);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 0.4;
    this.controls.maxDistance = 4.2;
    // Nicht unter den Tisch schauen.
    this.controls.maxPolarAngle = Math.PI * 0.52;
    this.controls.update();
  }

  set enabled(value: boolean) {
    this.controls.enabled = value;
  }

  update(): void {
    if (this.controls.enabled) this.controls.update();
  }

  dispose(): void {
    this.controls.dispose();
  }
}
