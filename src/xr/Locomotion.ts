import { Quaternion, Vector3, type Camera, type PerspectiveCamera } from 'three';
import type { XRRig } from './XRRig';
import type { XRInput } from './XRInput';
import { ComfortVignette } from './ComfortVignette';

const _fwd = new Vector3();
const _tmpQuat = new Quaternion();

export interface LocomotionSettings {
  /** Laufgeschwindigkeit in Metern pro Sekunde. */
  speed: number;
  /** Sprungdrehung statt stufenloser Drehung – deutlich magenfreundlicher. */
  snapTurn: boolean;
  /** Winkel je Sprung in Grad. */
  snapAngle: number;
  /** Grad pro Sekunde bei stufenloser Drehung. */
  smoothTurnSpeed: number;
  /** Tunnelblick beim Laufen einblenden. */
  vignette: boolean;
}

export const DEFAULT_LOCOMOTION: LocomotionSettings = {
  speed: 1.6,
  snapTurn: true,
  snapAngle: 30,
  smoothTurnSpeed: 90,
  vignette: true,
};

const SETTINGS_KEY = 'rbvr.locomotion';
/** Ab diesem Stickausschlag löst ein Snap-Turn aus. */
const SNAP_THRESHOLD = 0.7;
/** Darunter ist der Stick wieder „scharf“ für den nächsten Snap. */
const SNAP_RELEASE = 0.35;

/**
 * Fortbewegung in VR.
 *
 * Belegung (Quest Touch):
 *   linker Stick   – laufen und seitwärts treten, relativ zur Blickrichtung
 *   rechter Stick  – drehen (Sprungdrehung voreingestellt)
 *   X / A          – hinsetzen bzw. aufstehen
 *   Y / B          – Sitzposition neu zentrieren
 *
 * Der Tunnelblick beim Laufen ist eingeschaltet, weil stufenlose Bewegung in
 * VR sonst schnell Übelkeit auslöst. Wer das nicht braucht, schaltet ihn ab.
 */
export class Locomotion {
  settings: LocomotionSettings;
  private snapArmed = true;
  private readonly vignette: ComfortVignette;
  /** Geglätteter Bewegungsbetrag 0..1, steuert die Stärke des Tunnelblicks. */
  private motion = 0;

  constructor(
    private readonly rig: XRRig,
    private readonly input: XRInput,
    camera: PerspectiveCamera,
  ) {
    this.settings = { ...DEFAULT_LOCOMOTION, ...readStored() };
    this.vignette = new ComfortVignette();
    camera.add(this.vignette.mesh);
  }

  /** Einstellungen ändern und dauerhaft merken. */
  configure(patch: Partial<LocomotionSettings>): void {
    this.settings = { ...this.settings, ...patch };
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings));
    } catch {
      // Privater Modus oder voller Speicher: Einstellung gilt nur für diese Sitzung.
    }
  }

  /**
   * Einen Frame weiterrechnen.
   *
   * `dt` wird gedeckelt: Nach einem Einbruch (z. B. Nachladen einer Textur)
   * darf der Spieler nicht meterweit durch den Raum springen.
   */
  update(dt: number, camera: Camera): void {
    const step = Math.min(dt, 0.05);

    // --- Hinsetzen / Aufstehen ---------------------------------------------
    if (this.input.pressedEither('primary')) {
      if (this.rig.mode === 'standing') this.rig.sit(camera);
      else this.rig.stand(camera);
    }

    // --- Drehen (rechter Stick) ---------------------------------------------
    const turnAxis = this.input.state('right').axisX;
    if (this.settings.snapTurn) {
      if (this.snapArmed && Math.abs(turnAxis) > SNAP_THRESHOLD) {
        const dir = turnAxis > 0 ? -1 : 1; // Stick nach rechts = nach rechts drehen
        this.rig.rotateBy(camera, (dir * this.settings.snapAngle * Math.PI) / 180);
        this.snapArmed = false;
      } else if (Math.abs(turnAxis) < SNAP_RELEASE) {
        this.snapArmed = true;
      }
    } else if (turnAxis !== 0) {
      const rate = (this.settings.smoothTurnSpeed * Math.PI) / 180;
      this.rig.rotateBy(camera, -turnAxis * rate * step);
    }

    // --- Laufen (linker Stick) -----------------------------------------------
    const left = this.input.state('left');
    let moveAmount = 0;
    if (this.rig.mode === 'standing' && (left.axisX !== 0 || left.axisY !== 0)) {
      // Blickrichtung auf die Bodenebene projizieren.
      _fwd.set(0, 0, -1).applyQuaternion(camera.getWorldQuaternion(_tmpQuat));
      _fwd.y = 0;
      const len = Math.hypot(_fwd.x, _fwd.z);
      if (len > 1e-4) {
        const fx = _fwd.x / len;
        const fz = _fwd.z / len;
        // Rechts steht senkrecht auf vorn: (fx,fz) um -90 Grad gedreht.
        const rx = -fz;
        const rz = fx;
        // Stick nach vorn meldet -1, deshalb das Vorzeichen.
        let mx = fx * -left.axisY + rx * left.axisX;
        let mz = fz * -left.axisY + rz * left.axisX;
        // Diagonalen nicht schneller machen als Geradeaus.
        const m = Math.hypot(mx, mz);
        if (m > 1) {
          mx /= m;
          mz /= m;
        }
        moveAmount = Math.min(1, m);
        const d = this.settings.speed * step;
        this.rig.moveBy(camera, mx * d, mz * d);
      }
    }

    // --- Tunnelblick ------------------------------------------------------------
    // Schnell auf-, langsam abblenden: der Rand soll beim Anlaufen sofort da
    // sein, aber nach dem Stehenbleiben nicht abrupt verschwinden.
    const target = this.settings.vignette ? moveAmount : 0;
    const rate = target > this.motion ? 8 : 3;
    this.motion += (target - this.motion) * Math.min(1, rate * step);
    this.vignette.setStrength(this.motion);
  }

  /** Nach Sessionende alles zurücksetzen. */
  reset(): void {
    this.snapArmed = true;
    this.motion = 0;
    this.vignette.setStrength(0);
  }

  dispose(): void {
    this.vignette.dispose();
  }
}

function readStored(): Partial<LocomotionSettings> {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null ? (parsed as Partial<LocomotionSettings>) : {};
  } catch {
    return {};
  }
}
