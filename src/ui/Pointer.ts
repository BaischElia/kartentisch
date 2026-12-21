import {
  Matrix4,
  Raycaster,
  Vector2,
  Vector3,
  type Camera,
  type Object3D,
  type WebGLRenderer,
} from 'three';

/**
 * Zeigegerät für das In-World-Panel.
 *
 * In VR geht der Strahl aus dem `targetRaySpace` des Controllers, am Desktop
 * aus der Kamera durch den Mauszeiger. Beide Wege liefern dasselbe Ergebnis:
 * eine UV-Koordinate auf der Paneltafel.
 *
 * Der Raycaster ist einmal angelegt und wird wiederverwendet; im Frame
 * entsteht kein neues Objekt.
 */

export interface PointerHit {
  readonly u: number;
  readonly v: number;
  readonly distance: number;
}

const _matrix = new Matrix4();
const _origin = new Vector3();
const _direction = new Vector3();

export class Pointer {
  private readonly raycaster = new Raycaster();
  private readonly mouse = new Vector2(Number.NaN, Number.NaN);
  private mouseInside = false;
  private mouseClicked = false;
  /** Startpunkt des aktuellen Drucks – um Ziehen von Klicken zu trennen. */
  private downX = 0;
  private downY = 0;
  private downActive = false;

  constructor(
    private readonly renderer: WebGLRenderer,
    private readonly camera: Camera,
  ) {
    const el = renderer.domElement;
    el.addEventListener('pointermove', this.handleMove);
    el.addEventListener('pointerleave', this.handleLeave);
    el.addEventListener('pointerdown', this.handleDown);
    el.addEventListener('pointerup', this.handleUp);
  }

  /** Strahl eines Controllers gegen ein Ziel prüfen. */
  pickFrom(controllerRay: Object3D, target: Object3D): PointerHit | null {
    _matrix.identity().extractRotation(controllerRay.matrixWorld);
    _origin.setFromMatrixPosition(controllerRay.matrixWorld);
    _direction.set(0, 0, -1).applyMatrix4(_matrix).normalize();
    this.raycaster.set(_origin, _direction);
    return this.intersect(target);
  }

  /** Strahl der Maus gegen ein Ziel prüfen (nur ohne laufende XR-Session). */
  pickFromMouse(target: Object3D): PointerHit | null {
    if (!this.mouseInside || Number.isNaN(this.mouse.x)) return null;
    this.raycaster.setFromCamera(this.mouse, this.camera);
    return this.intersect(target);
  }

  /** Wahr genau einmal nach einem Mausklick. */
  consumeClick(): boolean {
    if (!this.mouseClicked) return false;
    this.mouseClicked = false;
    return true;
  }

  dispose(): void {
    const el = this.renderer.domElement;
    el.removeEventListener('pointermove', this.handleMove);
    el.removeEventListener('pointerleave', this.handleLeave);
    el.removeEventListener('pointerdown', this.handleDown);
    el.removeEventListener('pointerup', this.handleUp);
  }

  private intersect(target: Object3D): PointerHit | null {
    const hits = this.raycaster.intersectObject(target, false);
    const hit = hits[0];
    if (!hit || !hit.uv) return null;
    return { u: hit.uv.x, v: hit.uv.y, distance: hit.distance };
  }

  private readonly handleMove = (e: PointerEvent): void => {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.mouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.mouseInside = true;
  };

  private readonly handleLeave = (): void => {
    this.mouseInside = false;
  };

  private readonly handleDown = (e: PointerEvent): void => {
    // Nur die Haupttaste zählt; rechts/mitte gehören den OrbitControls.
    if (e.button !== 0) return;
    this.downX = e.clientX;
    this.downY = e.clientY;
    this.downActive = true;
  };

  /**
   * Erst beim Loslassen gilt es als Klick, und nur wenn der Zeiger kaum
   * gewandert ist. Sonst würde jedes Drehen der Kamera einen Knopf auslösen.
   */
  private readonly handleUp = (e: PointerEvent): void => {
    if (e.button !== 0 || !this.downActive) return;
    this.downActive = false;
    const moved = Math.hypot(e.clientX - this.downX, e.clientY - this.downY);
    if (moved <= 5) this.mouseClicked = true;
  };
}
