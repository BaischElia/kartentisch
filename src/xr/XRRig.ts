import { Group, Object3D, Vector3, type Camera } from 'three';
import { SEATS, SEATED_EYE_HEIGHT, type SeatLayout } from '../scene/layout';
import { clampToRoom, type Point2 } from '../scene/bounds';

const _fwd = new Vector3();
const _head = new Vector3();
const _p: Point2 = { x: 0, z: 0 };
const UP = new Vector3(0, 1, 0);

/** Sitzend am Tisch oder frei stehend und laufend. */
export type RigMode = 'seated' | 'standing';

/**
 * Trägt die Kamera und bewegt den Spieler durch den Raum.
 *
 * In WebXR wird die Kameratransformation vom Headset gesetzt (relativ zum
 * `local-floor`-Referenzraum). Der Spieler lässt sich daher nur bewegen,
 * indem der Eltern-Knoten der Kamera verschoben wird – genau das ist dieses Rig.
 *
 * Im Sitzmodus misst `recenter()` die reale Kopfpose und verschiebt das Rig so,
 * dass der Kopf exakt auf der Sitzposition landet und der Blick zum Dealer
 * zeigt. Dadurch ist es egal, wo und wie hoch der Spieler in der Realität
 * tatsächlich sitzt.
 *
 * Im Stehmodus ist der Höhenversatz null – die reale Körpergröße gilt
 * unverändert – und der Spieler bewegt sich per Stick über den Boden.
 */
export class XRRig {
  readonly root = new Group();
  private seat: SeatLayout;
  /** Zusätzlicher Höhenversatz, damit der Kopf auf Sitzhöhe landet. */
  private heightOffset = 0;
  private _mode: RigMode = 'seated';

  constructor(seatIndex = 2) {
    this.root.name = 'PlayerRig';
    this.seat = SEATS[seatIndex] ?? (SEATS[0] as SeatLayout);
  }

  get currentSeat(): SeatLayout {
    return this.seat;
  }

  get mode(): RigMode {
    return this._mode;
  }

  setSeat(index: number): void {
    const seat = SEATS[index];
    if (seat) this.seat = seat;
  }

  setHeightOffset(meters: number): void {
    this.heightOffset = meters;
  }

  get height(): number {
    return this.heightOffset;
  }

  /** Desktop-Fallback: Rig auf Null, Kamera direkt auf Augenhöhe des Sitzes. */
  placeForDesktop(camera: Object3D): void {
    this.root.position.set(0, 0, 0);
    this.root.quaternion.identity();
    camera.position.set(this.seat.eye[0], this.seat.eye[1] + this.heightOffset, this.seat.eye[2]);
    camera.rotation.set(0, this.seat.yaw, 0);
  }

  /** Setzt das Rig ohne Kopfmessung grob auf den Sitz (vor der ersten Frame). */
  placeForXR(): void {
    this.root.position.set(this.seat.eye[0], this.heightOffset, this.seat.eye[2]);
    this.root.rotation.set(0, this.seat.yaw, 0);
  }

  /**
   * Kalibriert Position und Blickrichtung anhand der aktuellen Kopfpose.
   * Muss aufgerufen werden, während eine XR-Session läuft (Kamera hat dann
   * eine gültige lokale Pose).
   */
  recenter(xrCamera: Camera): void {
    this._mode = 'seated';
    // three schreibt die Kopfpose des Headsets in camera.position/quaternion,
    // und zwar relativ zum Eltern-Knoten – also relativ zu diesem Rig.
    // Blickrichtung auf die XZ-Ebene projizieren -> Yaw des Kopfes.
    _fwd.set(0, 0, -1).applyQuaternion(xrCamera.quaternion);
    const headYaw = Math.atan2(-_fwd.x, -_fwd.z);

    // Rig so drehen, dass der Blick danach zum Dealer zeigt.
    const yaw = this.seat.yaw - headYaw;
    this.root.rotation.set(0, yaw, 0);

    // Kopfposition durch dieselbe Drehung schicken und ausgleichen.
    _fwd.copy(xrCamera.position).applyAxisAngle(UP, yaw);
    this.root.position.set(
      this.seat.eye[0] - _fwd.x,
      this.heightOffset,
      this.seat.eye[2] - _fwd.z,
    );
    this.root.updateMatrixWorld(true);
  }

  /**
   * Sitzhöhe anhand der gemessenen Kopfhöhe angleichen – nützlich, wenn der
   * Spieler sehr hoch oder tief sitzt.
   */
  calibrateHeight(xrCamera: Camera): void {
    const headY = xrCamera.position.y;
    if (headY > 0.4 && headY < 2.2) {
      this.heightOffset = SEATED_EYE_HEIGHT - headY;
    }
  }

  // --- Stehen und Laufen ---------------------------------------------------

  /**
   * In den Stehmodus wechseln. Der Spieler behält seine Blickrichtung und
   * steht dort, wo sein Kopf gerade ist – nur eben auf dem echten Boden.
   */
  stand(xrCamera: Camera): void {
    if (this._mode === 'standing') return;
    this._mode = 'standing';
    // Kopfposition in Weltkoordinaten festhalten, bevor der Versatz wegfällt.
    this.root.updateMatrixWorld(true);
    _head.setFromMatrixPosition(xrCamera.matrixWorld);
    this.heightOffset = 0;
    this.root.position.y = 0;
    // Die reale Kopfhöhe gilt jetzt unverändert; nur XZ muss gültig bleiben.
    clampToRoom(_head.x, _head.z, _p);
    this.shiftHeadTo(xrCamera, _p.x, _p.z);
  }

  /**
   * Zurück auf den Sitz. Höhe wird an der realen Kopfhöhe neu kalibriert,
   * damit der Blick danach auf Tischhöhe liegt.
   */
  sit(xrCamera: Camera): void {
    this._mode = 'seated';
    this.calibrateHeight(xrCamera);
    this.recenter(xrCamera);
  }

  /**
   * Verschiebt das Rig so, dass der Kopf auf (x, z) landet. Die Y-Achse und
   * die Drehung bleiben unverändert.
   */
  private shiftHeadTo(xrCamera: Camera, x: number, z: number): void {
    this.root.updateMatrixWorld(true);
    _head.setFromMatrixPosition(xrCamera.matrixWorld);
    this.root.position.x += x - _head.x;
    this.root.position.z += z - _head.z;
    this.root.updateMatrixWorld(true);
  }

  /**
   * Bewegt den Spieler um (dx, dz) in Weltkoordinaten und hält ihn dabei im
   * Raum und außerhalb der Tischplatte. Nur im Stehmodus wirksam.
   */
  moveBy(xrCamera: Camera, dx: number, dz: number): void {
    if (this._mode !== 'standing') return;
    this.root.updateMatrixWorld(true);
    _head.setFromMatrixPosition(xrCamera.matrixWorld);
    clampToRoom(_head.x + dx, _head.z + dz, _p);
    this.root.position.x += _p.x - _head.x;
    this.root.position.z += _p.z - _head.z;
    this.root.updateMatrixWorld(true);
  }

  /**
   * Dreht den Spieler um die eigene Kopfachse.
   *
   * Entscheidend ist der Drehpunkt: Würde man einfach das Rig um seinen
   * Ursprung drehen, würde der Kopf auf einem Kreis durch den Raum schwenken.
   * Deshalb wird um die Weltposition des Kopfes gedreht.
   */
  rotateBy(xrCamera: Camera, angle: number): void {
    this.root.updateMatrixWorld(true);
    _head.setFromMatrixPosition(xrCamera.matrixWorld);
    const hx = _head.x;
    const hz = _head.z;
    const s = Math.sin(angle);
    const cs = Math.cos(angle);
    const ox = this.root.position.x - hx;
    const oz = this.root.position.z - hz;
    this.root.position.x = hx + ox * cs + oz * s;
    this.root.position.z = hz - ox * s + oz * cs;
    this.root.rotation.y += angle;
    this.root.updateMatrixWorld(true);
  }
}
