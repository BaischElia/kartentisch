import {
  BufferGeometry,
  CylinderGeometry,
  Float32BufferAttribute,
  Group,
  Line,
  LineBasicMaterial,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  type Material,
  type WebGLRenderer,
} from 'three';

export interface ControllerPair {
  /** Zielstrahl-Raum (targetRaySpace) – für Zeigen/UI. */
  readonly ray: Group;
  /** Griff-Raum (gripSpace) – für Greifen von Chips und Karten. */
  readonly grip: Group;
  /** Welche Hand das Gerät hält; erst nach `connected` bekannt. */
  handedness: 'left' | 'right' | 'none';
  /** Sichtbare Länge des Strahls – wird auf den Treffer gekürzt. */
  readonly pointer: Line;
}

/**
 * Minimale Controller-Darstellung für Phase 1: ein Zeigestrahl und ein
 * schlanker Griff-Stummel. Hand-Tracking-Meshes und das Greif-System folgen
 * in Phase 4; die Ereignisse (`selectstart`, `squeezestart`) stehen hier aber
 * schon zur Verfügung.
 *
 * Kosten: 2 Linien + 2 Zylinder, geteilte Materialien = 4 Draw Calls, nur
 * während einer Session sichtbar.
 */
export class Controllers {
  readonly root = new Group();
  readonly pairs: ControllerPair[] = [];
  private readonly disposables: (BufferGeometry | Material)[] = [];

  constructor(renderer: WebGLRenderer, onSqueeze: (index: number) => void) {
    this.root.name = 'Controllers';

    const rayGeo = new BufferGeometry();
    rayGeo.setAttribute('position', new Float32BufferAttribute([0, 0, 0, 0, 0, -1.6], 3));
    const rayMat = new LineBasicMaterial({
      color: 0xd9b65f,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    });
    const gripGeo = new CylinderGeometry(0.012, 0.018, 0.1, 8);
    gripGeo.rotateX(-Math.PI / 2);
    const gripMat = new MeshBasicMaterial({ color: 0x2b2b2f });
    this.disposables.push(rayGeo, rayMat, gripGeo, gripMat);

    for (let i = 0; i < 2; i++) {
      const ray = renderer.xr.getController(i);
      const line = new Line(rayGeo, rayMat);
      line.name = 'pointer';
      line.frustumCulled = false;
      ray.add(line);

      const grip = renderer.xr.getControllerGrip(i);
      const stub = new Mesh(gripGeo, gripMat);
      stub.frustumCulled = false;
      grip.add(stub);

      const pair: ControllerPair = {
        ray: ray as Group,
        grip: grip as Group,
        handedness: 'none',
        pointer: line,
      };

      // Strahl nur zeigen, solange der Controller verbunden ist.
      ray.addEventListener('connected', (event) => {
        ray.visible = true;
        grip.visible = true;
        // `event.data` ist die XRInputSource und kennt die Händigkeit.
        const source = (event as unknown as { data?: XRInputSource }).data;
        const hand = source?.handedness;
        pair.handedness = hand === 'left' || hand === 'right' ? hand : 'none';
      });
      ray.addEventListener('disconnected', () => {
        ray.visible = false;
        grip.visible = false;
        pair.handedness = 'none';
      });
      ray.visible = false;
      grip.visible = false;

      // Squeeze = Recenter-Shortcut.
      ray.addEventListener('squeezestart', () => onSqueeze(i));

      this.root.add(ray, grip);
      this.pairs.push(pair);
    }
  }

  /**
   * Strahllänge eines Controllers setzen. Ohne Treffer bleibt er auf voller
   * Länge; trifft er das Panel, endet er genau dort – das macht das Zielen
   * erheblich einfacher.
   */
  setRayLength(index: number, meters: number): void {
    const pair = this.pairs[index];
    if (!pair) return;
    // Die Linie ist 1.6 m lang modelliert; skalieren ist billiger als neu
    // aufzubauen.
    pair.pointer.scale.z = Math.max(0.05, meters / 1.6);
  }

  /** In das Rig einhängen, damit die Controller mit dem Spieler mitwandern. */
  attachTo(parent: Object3D): void {
    parent.add(this.root);
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
    this.disposables.length = 0;
  }
}
