import { Group, Object3D, Vector3, type Camera } from 'three';
import { SEATS, SEATED_EYE_HEIGHT, type SeatLayout } from '../scene/layout';

const _fwd = new Vector3();
const UP = new Vector3(0, 1, 0);

/**
 * Trägt die Kamera und positioniert den Spieler auf seinem Sitz.
 *
 * In WebXR wird die Kameratransformation vom Headset gesetzt (relativ zum
 * `local-floor`-Referenzraum). Der Spieler lässt sich daher nur bewegen,
 * indem der Eltern-Knoten der Kamera verschoben wird – genau das ist dieses Rig.
 *
 * `recenter()` misst die aktuelle Kopfpose und verschiebt das Rig so, dass der
 * Kopf exakt auf der Sitzposition landet und der Blick zum Dealer zeigt.
 * Damit funktioniert das Spiel unabhängig davon, wo und wie hoch der Spieler
 * in der Realität tatsächlich sitzt.
 */
export class XRRig {
  readonly root = new Group();
  private seat: SeatLayout;
  /** Zusätzlicher Höhenversatz aus den Einstellungen (Feinjustage). */
  private heightOffset = 0;

  constructor(seatIndex = 2) {
    this.root.name = 'PlayerRig';
    this.seat = SEATS[seatIndex] ?? (SEATS[0] as SeatLayout);
  }

  get currentSeat(): SeatLayout {
    return this.seat;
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
}
